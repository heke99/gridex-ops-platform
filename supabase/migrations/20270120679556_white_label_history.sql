-- PROD-310: bolagets tillhörighet till en plattform sparas med från och till, så att historiken stannar där den hör hemma.
-- PROD-269: ett gammalt formulär får inte skriva över en ändring som någon annan har gjort.
BEGIN;

-- Inget byte får ske mellan bakåtfyllningen och triggern som tar över.
LOCK TABLE public.companies IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public.white_label_company_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  white_label_platform_id uuid NOT NULL REFERENCES public.white_label_platforms(id) ON DELETE CASCADE,
  valid_from timestamptz NOT NULL,
  valid_to timestamptz,
  -- Namn och status när bolaget lämnade plattformen. Senare ändringar visas inte för den tidigare plattformen.
  company_name text,
  company_status text,
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX white_label_company_periods_open_uidx ON public.white_label_company_periods (company_id) WHERE valid_to IS NULL;
CREATE INDEX white_label_company_periods_platform_idx ON public.white_label_company_periods (white_label_platform_id, company_id);
ALTER TABLE public.white_label_company_periods ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.white_label_company_periods FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.white_label_company_periods TO service_role;
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by) VALUES
  ('white_label_company_periods', 'tenant', 'When a company belonged to a white-label platform, with its name and status when it left.', NULL, 'migration:20270120679556')
ON CONFLICT (table_name) DO NOTHING;

-- Tidigare byten finns i loggen. Saknas logg gäller dagens plattform sedan start, precis som siffrorna räknades förut.
INSERT INTO public.white_label_company_periods (company_id, white_label_platform_id, valid_from, valid_to, company_name)
WITH changes AS (
  SELECT log.company_id, log.created_at,
    nullif(log.old_values->>'white_label_platform_id', '')::uuid AS old_platform,
    nullif(log.new_values->>'white_label_platform_id', '')::uuid AS new_platform,
    row_number() OVER (PARTITION BY log.company_id ORDER BY log.created_at, log.id) AS nr,
    lead(log.created_at) OVER (PARTITION BY log.company_id ORDER BY log.created_at, log.id) AS next_at
  FROM public.audit_logs log
  WHERE log.action IN ('white_label.assign', 'white_label.detach')
), periods AS (
  SELECT company_id, old_platform AS platform, '-infinity'::timestamptz AS valid_from, created_at AS valid_to FROM changes WHERE nr = 1
  UNION ALL
  SELECT c.company_id, CASE WHEN c.next_at IS NULL THEN company.white_label_platform_id ELSE c.new_platform END, c.created_at, c.next_at
  FROM changes c JOIN public.companies company ON company.id = c.company_id
  UNION ALL
  SELECT company.id, company.white_label_platform_id, '-infinity'::timestamptz, NULL FROM public.companies company
  WHERE NOT EXISTS (SELECT FROM changes c WHERE c.company_id = company.id)
)
SELECT p.company_id, p.platform, p.valid_from, p.valid_to, CASE WHEN p.valid_to IS NOT NULL THEN company.name END FROM periods p
JOIN public.companies company ON company.id = p.company_id
JOIN public.white_label_platforms platform ON platform.id = p.platform;

CREATE FUNCTION public.gridex_record_white_label_period_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  UPDATE public.white_label_company_periods SET valid_to = greatest(now(), valid_from), company_name = OLD.name, company_status = OLD.status
  WHERE company_id = NEW.id AND valid_to IS NULL
    AND white_label_platform_id IS DISTINCT FROM NEW.white_label_platform_id;
  IF NEW.white_label_platform_id IS NOT NULL THEN
    INSERT INTO public.white_label_company_periods (company_id, white_label_platform_id, valid_from)
    VALUES (NEW.id, NEW.white_label_platform_id, now())
    ON CONFLICT (company_id) WHERE valid_to IS NULL DO NOTHING;
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_record_white_label_period_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER white_label_period_record AFTER INSERT OR UPDATE OF white_label_platform_id ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.gridex_record_white_label_period_v1();

CREATE FUNCTION public.gridex_assign_company_to_whitelabel_checked_v1(
  p_company_id uuid, p_white_label_platform_id uuid, p_expected_white_label_platform_id uuid
) RETURNS public.companies
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE
  v_current uuid;
BEGIN
  IF NOT public.gridex_user_is_platform_admin() THEN
    RAISE EXCEPTION 'Only platform superadmins can assign white-label platforms' USING ERRCODE = '42501';
  END IF;
  SELECT c.white_label_platform_id INTO v_current FROM public.companies c WHERE c.id = p_company_id FOR UPDATE;
  IF v_current IS DISTINCT FROM p_expected_white_label_platform_id THEN
    RAISE EXCEPTION 'white_label_assignment_changed' USING ERRCODE = 'PT409';
  END IF;
  RETURN public.gridex_assign_company_to_whitelabel(p_company_id, p_white_label_platform_id);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_assign_company_to_whitelabel_checked_v1(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gridex_assign_company_to_whitelabel_checked_v1(uuid, uuid, uuid) TO authenticated, service_role;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.gridex_whitelabel_portfolio_overview(uuid,date)'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($a$  where c.white_label_platform_id = p_white_label_platform_id
    and c.status <> 'deleted_test_only'
  order by c.name;$a$, $b$  where c.white_label_platform_id = p_white_label_platform_id
    and c.status <> 'deleted_test_only'
    and exists (
      select 1 from public.white_label_company_periods period
      where period.company_id = c.id
        and period.white_label_platform_id = p_white_label_platform_id
        and period.valid_from < ((v_month + interval '1 month') at time zone 'Europe/Stockholm')
        and (period.valid_to is null or period.valid_to >= ((v_month + interval '1 month') at time zone 'Europe/Stockholm'))
    )
  union all
  -- En tidigare plattform ser bara siffror som sparats för de månader då bolaget hörde dit.
  select left_period.company_id, left_period.company_name, left_period.company_status,
         saved.active_customers, saved.new_customers, saved.churned_customers, saved.net_change,
         saved.poa_requested, saved.poa_active, saved.metering_requests_total, saved.metering_requests_historical,
         f.m1, f.m3, f.m6, f.m12
  from public.companies c
  join lateral (
    select period.company_id, period.company_name, period.company_status
    from public.white_label_company_periods period
    where period.company_id = c.id
      and period.white_label_platform_id = p_white_label_platform_id
      and period.valid_from < ((v_month + interval '1 month') at time zone 'Europe/Stockholm')
      and period.valid_to >= ((v_month + interval '1 month') at time zone 'Europe/Stockholm')
    order by period.valid_to desc
    limit 1
  ) left_period on true
  join public.company_monthly_metrics saved
    on saved.company_id = c.id and saved.month = v_month and saved.portfolio_computed_at is not null
  cross join lateral (
    select sum(x.forecast_kwh) filter (where x.month_index <= 1) as m1,
           sum(x.forecast_kwh) filter (where x.month_index <= 3) as m3,
           sum(x.forecast_kwh) filter (where x.month_index <= 6) as m6,
           sum(x.forecast_kwh) as m12
    from public.customer_portfolio_forecast_snapshots x
    where x.company_id = c.id and x.as_of_month = v_month
  ) f
  where c.white_label_platform_id is distinct from p_white_label_platform_id
    and c.status <> 'deleted_test_only'
  order by 2;$b$)
  ) AS changes(anchor, replacement)
  LOOP
    IF cardinality(string_to_array(definition, change.anchor)) <> 2 THEN
      RAISE EXCEPTION 'whitelabel_portfolio_overview_prerequisite_changed: %', left(change.anchor, 80);
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

COMMIT;
