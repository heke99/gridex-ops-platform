-- V2-ED-DDQ (manuell del, lagkrav från 2027-01-01, rättningsplan 2026-12-07 steg 3).
-- Energidelning som elhandlare hanteras manuellt i OPS: anmälan tas emot, granskas,
-- kompletteras vid behov och bekräftas. Registret är per bolag (company_id NOT NULL)
-- och läses bara med behörigheten ediel.energy_sharing.manage i just det bolaget.
-- Skrivning sker endast genom funktionerna nedan; inga direkta skrivrättigheter.
-- Automatiskt avdrag och DGI förblir spärrade (lib/ediel/core/futureCapabilityPolicy.ts).
-- Varje ärende registrerar de ingående uttags- och inmatningspunkterna
-- (elmarknadslagen 13 kap. 9 och 11 §§): mätpunkts-id, typ, andel och giltighet,
-- bara för bolagets egna mätpunkter (public.energy_sharing_case_points).
--
-- Dataskydd: ändamål = fullgöra elhandlarens skyldighet vid energidelning
-- (elmarknadslagen 14 kap. 6 §). Rättslig grund = rättslig förpliktelse.
-- Registret lagrar inget personnummer, bara kund-id och anläggnings-id.
-- Gallring: 36 månader efter att ärendet avslutats eller avvisats
-- (gridex_purge_energy_sharing_cases_v1, lib/gdpr/energySharingRetention.ts),
-- utom vid legal hold. Varje ändring och gallring skrivs i audit_logs.

INSERT INTO public.permissions(key, name, category, description, is_active)
VALUES ('ediel.energy_sharing.manage', 'Hantera energidelning (manuellt register)', 'ediel',
  'Ta emot, granska, komplettera, bekräfta och avsluta anmälningar om energidelning för bolaget.', true)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role_id, role_key, permission_id, permission_key, effect)
SELECT r.id, r.key, p.id, p.key, 'allow'
FROM public.roles r
JOIN public.permissions p ON p.key = 'ediel.energy_sharing.manage'
WHERE r.key IN ('super_admin', 'company_admin', 'admin', 'operations_manager', 'operations_agent')
  AND NOT EXISTS (
    SELECT 1 FROM public.role_permissions existing
    WHERE existing.role_id = r.id AND (existing.permission_id = p.id OR existing.permission_key = p.key)
  );

-- Personalprofilen får behörigheten i 20261208700100.

CREATE TABLE public.energy_sharing_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  customer_id uuid REFERENCES public.customers(id) ON DELETE RESTRICT,
  metering_point_id text NOT NULL CHECK (metering_point_id ~ '^[0-9]{18}$'),
  status text NOT NULL DEFAULT 'anmald'
    CHECK (status IN ('anmald', 'granskning', 'komplettering', 'bekraftad', 'avvisad', 'avslutad')),
  notified_at timestamptz NOT NULL,
  sharing_start_date date,
  handler_note text CHECK (length(handler_note) <= 1000),
  purpose text NOT NULL DEFAULT 'energidelning_elmarknadslagen_14_kap_6_par'
    CHECK (purpose = 'energidelning_elmarknadslagen_14_kap_6_par'),
  legal_basis text NOT NULL DEFAULT 'rattslig_forpliktelse' CHECK (legal_basis = 'rattslig_forpliktelse'),
  confirmed_at timestamptz,
  closed_at timestamptz,
  retain_until timestamptz,
  legal_hold boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT energy_sharing_cases_confirmed CHECK (status NOT IN ('bekraftad', 'avslutad') OR confirmed_at IS NOT NULL),
  CONSTRAINT energy_sharing_cases_closed CHECK ((status IN ('avvisad', 'avslutad')) = (closed_at IS NOT NULL AND retain_until IS NOT NULL)),
  CONSTRAINT energy_sharing_cases_company_id_key UNIQUE (company_id, id)
);
CREATE INDEX energy_sharing_cases_company_status_idx ON public.energy_sharing_cases (company_id, status, notified_at DESC);
CREATE INDEX energy_sharing_cases_customer_idx ON public.energy_sharing_cases (customer_id);
CREATE UNIQUE INDEX energy_sharing_cases_one_open_per_point
  ON public.energy_sharing_cases (company_id, metering_point_id)
  WHERE status IN ('anmald', 'granskning', 'komplettering', 'bekraftad');

ALTER TABLE public.energy_sharing_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.energy_sharing_cases FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.energy_sharing_cases FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.energy_sharing_cases TO authenticated, service_role;
-- Läsning kräver både åtkomst till bolaget och behörigheten i just det bolaget.
CREATE POLICY energy_sharing_cases_company_read ON public.energy_sharing_cases
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.gridex_can_read_company(company_id));
CREATE POLICY energy_sharing_cases_permission_fence ON public.energy_sharing_cases
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.gridex_actor_has_company_permission((SELECT auth.uid()), company_id, 'ediel.energy_sharing.manage'));

-- Ingående punkter per ärende. Andelen är punktens del av den delade energin för
-- sin typ; summan per ärende och typ får inte överstiga 1 under samma period.
-- Raderas med ärendet (gallring följer ärendet).
CREATE TABLE public.energy_sharing_case_points (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  case_id uuid NOT NULL,
  metering_point_id text NOT NULL CHECK (metering_point_id ~ '^[0-9]{18}$'),
  point_type text NOT NULL CHECK (point_type IN ('uttag', 'inmatning')),
  share numeric(7, 6) NOT NULL CHECK (share > 0 AND share <= 1),
  valid_from date NOT NULL,
  valid_to date,
  handler_note text CHECK (length(handler_note) <= 1000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT energy_sharing_case_points_validity CHECK (valid_to IS NULL OR valid_to >= valid_from),
  CONSTRAINT energy_sharing_case_points_case_fkey FOREIGN KEY (company_id, case_id)
    REFERENCES public.energy_sharing_cases (company_id, id) ON DELETE CASCADE,
  CONSTRAINT energy_sharing_case_points_unique UNIQUE (company_id, case_id, metering_point_id, point_type, valid_from)
);
CREATE INDEX energy_sharing_case_points_company_case_idx ON public.energy_sharing_case_points (company_id, case_id);
CREATE INDEX energy_sharing_case_points_point_idx ON public.energy_sharing_case_points (company_id, metering_point_id);

ALTER TABLE public.energy_sharing_case_points ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.energy_sharing_case_points FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.energy_sharing_case_points FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.energy_sharing_case_points TO authenticated, service_role;
CREATE POLICY energy_sharing_case_points_company_read ON public.energy_sharing_case_points
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.gridex_can_read_company(company_id));
CREATE POLICY energy_sharing_case_points_permission_fence ON public.energy_sharing_case_points
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.gridex_actor_has_company_permission((SELECT auth.uid()), company_id, 'ediel.energy_sharing.manage'));
CREATE POLICY energy_sharing_case_points_company_guard ON public.energy_sharing_case_points
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id))
  WITH CHECK (public.gridex_can_read_company(company_id));
-- Restriktivt bolagsskydd för alla kommandon (F-6). Klienter har bara SELECT;
-- skrivningar sker endast i funktionerna nedan.
CREATE POLICY energy_sharing_cases_company_guard ON public.energy_sharing_cases
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id))
  WITH CHECK (public.gridex_can_read_company(company_id));

CREATE FUNCTION public.gridex_energy_sharing_register_v1(
  p_company_id uuid, p_customer_id uuid, p_metering_point_id text,
  p_notified_at timestamptz, p_sharing_start_date date, p_note text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_notified_at IS NULL OR p_metering_point_id IS NULL
     OR p_metering_point_id !~ '^[0-9]{18}$' OR length(coalesce(p_note, '')) > 1000 THEN
    RAISE EXCEPTION 'energy_sharing_invalid_command' USING ERRCODE = '22023';
  END IF;
  IF NOT public.gridex_actor_has_company_permission(v_actor, p_company_id, 'ediel.energy_sharing.manage') THEN
    RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_customer_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.customers c WHERE c.id = p_customer_id AND c.company_id = p_company_id
  ) THEN
    RAISE EXCEPTION 'energy_sharing_customer_not_in_company' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.energy_sharing_cases (company_id, customer_id, metering_point_id, notified_at,
    sharing_start_date, handler_note, created_by)
  VALUES (p_company_id, p_customer_id, p_metering_point_id, p_notified_at, p_sharing_start_date,
    nullif(btrim(p_note), ''), v_actor)
  RETURNING id INTO v_id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, v_actor, 'energy_sharing_case', v_id::text, 'energy_sharing.registered',
    jsonb_build_object('status', 'anmald', 'metering_point_id', p_metering_point_id),
    jsonb_build_object('finding', 'V2-ED-DDQ', 'manual', true));
  RETURN v_id;
END
$$;

CREATE FUNCTION public.gridex_energy_sharing_transition_v1(
  p_company_id uuid, p_case_id uuid, p_to_status text, p_note text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_case public.energy_sharing_cases%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_allowed boolean;
BEGIN
  IF p_company_id IS NULL OR p_case_id IS NULL OR p_to_status IS NULL OR length(coalesce(v_note, '')) > 1000 THEN
    RAISE EXCEPTION 'energy_sharing_invalid_command' USING ERRCODE = '22023';
  END IF;
  IF NOT public.gridex_actor_has_company_permission(v_actor, p_company_id, 'ediel.energy_sharing.manage') THEN
    RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_case FROM public.energy_sharing_cases
  WHERE id = p_case_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'energy_sharing_case_not_found' USING ERRCODE = 'P0002'; END IF;
  -- Samma livscykel som lib/ediel/energySharing/manualCases.ts.
  v_allowed := (v_case.status, p_to_status) IN (
    ('anmald', 'granskning'),
    ('granskning', 'komplettering'), ('granskning', 'bekraftad'), ('granskning', 'avvisad'),
    ('komplettering', 'granskning'), ('komplettering', 'avvisad'),
    ('bekraftad', 'avslutad'));
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'energy_sharing_transition_invalid:%->%', v_case.status, p_to_status USING ERRCODE = '23514';
  END IF;
  IF p_to_status IN ('komplettering', 'avvisad') AND v_note IS NULL THEN
    RAISE EXCEPTION 'energy_sharing_note_required' USING ERRCODE = '22023';
  END IF;
  UPDATE public.energy_sharing_cases SET
    status = p_to_status,
    handler_note = coalesce(v_note, handler_note),
    confirmed_at = CASE WHEN p_to_status = 'bekraftad' THEN now() ELSE confirmed_at END,
    closed_at = CASE WHEN p_to_status IN ('avvisad', 'avslutad') THEN now() ELSE closed_at END,
    retain_until = CASE WHEN p_to_status IN ('avvisad', 'avslutad') THEN now() + interval '36 months' ELSE retain_until END,
    updated_at = now()
  WHERE id = v_case.id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (p_company_id, v_actor, 'energy_sharing_case', v_case.id::text, 'energy_sharing.' || p_to_status,
    jsonb_build_object('status', v_case.status), jsonb_build_object('status', p_to_status),
    jsonb_build_object('finding', 'V2-ED-DDQ', 'manual', true, 'note_recorded', v_note IS NOT NULL));
  RETURN jsonb_build_object('caseId', v_case.id, 'from', v_case.status, 'to', p_to_status);
END
$$;

-- Lägger till en ingående punkt i ett öppet ärende. Punkten måste vara en av
-- bolagets mätpunkter. Svar: punktens id.
CREATE FUNCTION public.gridex_energy_sharing_add_point_v1(
  p_company_id uuid, p_case_id uuid, p_metering_point_id text, p_point_type text,
  p_share numeric, p_valid_from date, p_valid_to date, p_note text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_case public.energy_sharing_cases%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_total numeric;
  v_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_case_id IS NULL OR p_metering_point_id IS NULL
     OR p_metering_point_id !~ '^[0-9]{18}$' OR p_point_type IS NULL OR p_point_type NOT IN ('uttag', 'inmatning')
     OR p_share IS NULL OR p_share <= 0 OR p_share > 1 OR p_valid_from IS NULL
     OR (p_valid_to IS NOT NULL AND p_valid_to < p_valid_from) OR length(coalesce(v_note, '')) > 1000 THEN
    RAISE EXCEPTION 'energy_sharing_invalid_command' USING ERRCODE = '22023';
  END IF;
  IF NOT public.gridex_actor_has_company_permission(v_actor, p_company_id, 'ediel.energy_sharing.manage') THEN
    RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_case FROM public.energy_sharing_cases
  WHERE id = p_case_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'energy_sharing_case_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_case.status IN ('avvisad', 'avslutad') THEN
    RAISE EXCEPTION 'energy_sharing_case_closed' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT FROM public.metering_points mp
    WHERE mp.company_id = p_company_id AND mp.ediel_metering_point_id = p_metering_point_id) THEN
    RAISE EXCEPTION 'energy_sharing_point_not_in_company' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(sum(p.share), 0) INTO v_total FROM public.energy_sharing_case_points p
  WHERE p.company_id = p_company_id AND p.case_id = p_case_id AND p.point_type = p_point_type
    AND p.valid_from <= coalesce(p_valid_to, 'infinity'::date)
    AND coalesce(p.valid_to, 'infinity'::date) >= p_valid_from;
  IF v_total + p_share > 1 THEN
    RAISE EXCEPTION 'energy_sharing_share_total_exceeded' USING ERRCODE = '23514';
  END IF;
  INSERT INTO public.energy_sharing_case_points (company_id, case_id, metering_point_id, point_type, share,
    valid_from, valid_to, handler_note, created_by)
  VALUES (p_company_id, p_case_id, p_metering_point_id, p_point_type, p_share, p_valid_from, p_valid_to, v_note, v_actor)
  RETURNING id INTO v_id;
  UPDATE public.energy_sharing_cases SET updated_at = now() WHERE id = p_case_id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, v_actor, 'energy_sharing_case', p_case_id::text, 'energy_sharing.point_added',
    jsonb_build_object('point_id', v_id, 'metering_point_id', p_metering_point_id, 'point_type', p_point_type,
      'share', p_share, 'valid_from', p_valid_from, 'valid_to', p_valid_to),
    jsonb_build_object('finding', 'V2-ED-DDQ', 'manual', true));
  RETURN v_id;
END
$$;

-- Gallring per bolag, anropas av lib/gdpr/energySharingRetention.ts (service_role).
CREATE FUNCTION public.gridex_purge_energy_sharing_cases_v1(
  p_company_id uuid, p_actor_user_id uuid, p_dry_run boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_ids uuid[];
BEGIN
  IF p_company_id IS NULL OR p_dry_run IS NULL OR (NOT p_dry_run AND p_actor_user_id IS NULL) THEN
    RAISE EXCEPTION 'energy_sharing_retention_invalid_command' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}') INTO v_ids FROM public.energy_sharing_cases c
  WHERE c.company_id = p_company_id AND c.status IN ('avvisad', 'avslutad')
    AND c.retain_until < now() AND NOT c.legal_hold;
  IF p_dry_run OR cardinality(v_ids) = 0 THEN
    RETURN jsonb_build_object('mode', CASE WHEN p_dry_run THEN 'dry_run' ELSE 'execute' END, 'due', cardinality(v_ids), 'deleted', 0);
  END IF;
  DELETE FROM public.energy_sharing_cases WHERE company_id = p_company_id AND id = ANY (v_ids);
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  SELECT p_company_id, p_actor_user_id, 'energy_sharing_case', id::text, 'energy_sharing.purged', NULL,
    jsonb_build_object('finding', 'V2-ED-DDQ', 'retention', '36_months_after_close')
  FROM unnest(v_ids) AS id;
  RETURN jsonb_build_object('mode', 'execute', 'due', cardinality(v_ids), 'deleted', cardinality(v_ids));
END
$$;

-- Tenant-klassning (F-6): båda tabellerna är per bolag (company_id NOT NULL).
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES
  ('energy_sharing_cases', 'tenant', 'Energidelningsärenden per bolag (V2-ED-DDQ); company_id NOT NULL, RLS per bolag och behörighet.', NULL, 'migration:20261208700000'),
  ('energy_sharing_case_points', 'tenant', 'Ingående uttags- och inmatningspunkter per energidelningsärende; company_id NOT NULL, RLS per bolag och behörighet.', NULL, 'migration:20261208700000')
ON CONFLICT (table_name) DO NOTHING;

REVOKE ALL ON FUNCTION public.gridex_energy_sharing_register_v1(uuid, uuid, text, timestamptz, date, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_transition_v1(uuid, uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gridex_purge_energy_sharing_cases_v1(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_energy_sharing_register_v1(uuid, uuid, text, timestamptz, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_energy_sharing_transition_v1(uuid, uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_energy_sharing_cases_v1(uuid, uuid, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_add_point_v1(uuid, uuid, text, text, numeric, date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gridex_energy_sharing_add_point_v1(uuid, uuid, text, text, numeric, date, date, text) TO authenticated;
