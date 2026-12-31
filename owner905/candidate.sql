CREATE VIEW public.grid_owner_manual_contact_candidates_v1 WITH (security_invoker='true') AS
 SELECT id,
    grid_owner_id,
    company_id,
    channel_type,
    email,
    source,
    is_enabled,
    is_verified,
    verified_at,
    (EXISTS ( SELECT
           FROM gridex_ediel_readiness.manual_contact_technical_addresses_v1 t
          WHERE (t.address = lower(regexp_replace(c.email, '^[[:space:]]+|[[:space:]]+$'::text, ''::text, 'g'::text))))) AS is_technical_address
   FROM public.grid_owner_contact_channels c
  WHERE (is_verified AND is_enabled);
