-- OPS-075: fingeravtrycket ändrades inte när ett erbjudandes giltighet började eller slutade under dagen.
-- Då gav en varm cache ett utgånget erbjudande och en villkorad läsning 304. Nu ingår den senast passerade
-- giltighetsgränsen för bolagets publiceringar i kanalen, så att både 304 och cachen byter vid gränsen.
CREATE OR REPLACE FUNCTION public.public_contract_feed_fingerprint_v1(p_company_id uuid, p_customer_type text DEFAULT NULL::text, p_channel text DEFAULT 'website'::text)
 RETURNS TABLE(fingerprint text, publication_revision bigint, publication_updated_at timestamp with time zone, stockholm_date date)
 LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog' AS $$
  select
    md5(concat_ws(
      ':',
      p_company_id::text,
      p_channel,
      coalesce(p_customer_type,'all'),
      (current_timestamp at time zone 'Europe/Stockholm')::date::text,
      coalesce(r.revision,0)::text,
      coalesce(r.revision_token::text,'initial'),
      case when public.ediel_production_offer_open_v1(p_company_id) then 'production-on' else 'production-off' end,
      -- valid_from gäller från och med och valid_to till: samma gränser som date_window_valid i vyn.
      coalesce((
        select extract(epoch from max(b.at))::text
        from public.tenant_contract_assignments a
        join public.contract_publications p on p.assignment_id=a.id and p.channel=p_channel
        join public.contract_publication_versions v on v.contract_publication_id=p.id
        cross join lateral (values (v.valid_from),(v.valid_to)) b(at)
        where a.company_id=p_company_id and b.at<=current_timestamp
      ),'no-boundary')
    )) as fingerprint,
    coalesce(r.revision,0)::bigint as publication_revision,
    r.updated_at as publication_updated_at,
    (current_timestamp at time zone 'Europe/Stockholm')::date as stockholm_date
  from (select 1) seed
  left join public.contract_publication_revisions r
    on r.company_id=p_company_id and r.channel=p_channel;
$$;
