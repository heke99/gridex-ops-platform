CREATE FUNCTION public.gridex_normalize_email(p_email text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public', 'auth', 'extensions'
    AS $$
  select nullif(lower(btrim(coalesce(p_email, ''))), '')
$$;
alter table public.customers add normalized_email text GENERATED ALWAYS AS (public.gridex_normalize_email(email)) STORED;
