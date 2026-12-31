CREATE FUNCTION gridex_protected_customers.person_v1(p_flagged boolean) RETURNS TABLE(company_id uuid, customer_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    SET jit TO 'off'
    SET enable_seqscan TO 'off'
    AS $$
  WITH RECURSIVE person(company_id, customer_id) AS (
    SELECT r.company_id, r.customer_id FROM (
      SELECT p.company_id, p.customer_id FROM public.customer_protected_identities p WHERE p.revoked_at IS NULL
      UNION
      SELECT s.company_id, s.customer_id FROM public.customer_sites s
        WHERE p_flagged AND s.protected_identity AND s.customer_id IS NOT NULL AND s.company_id IS NOT NULL) r
    UNION
    SELECT c.company_id, c.other FROM person p CROSS JOIN LATERAL (
      SELECT m.company_id, m.id AS other FROM public.customers m WHERE m.merged_into_customer_id = p.customer_id AND m.company_id = p.company_id
      UNION ALL
      SELECT i.company_id, i.id FROM public.customers m JOIN public.customers i ON i.id = m.merged_into_customer_id AND i.company_id = m.company_id
        WHERE m.id = p.customer_id AND m.company_id = p.company_id) c
  )
  SELECT person.company_id, person.customer_id FROM person
$$;

CREATE FUNCTION gridex_protected_customers.is_protected_v1(p_company_id uuid, p_customer_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT p_customer_id IS NOT NULL AND EXISTS (SELECT 1 FROM gridex_protected_customers.person_v1(false) p
    WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id)
$$;
CREATE FUNCTION public.gridex_luhn_valid(p_value text) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public', 'pg_temp'
    AS $_$
declare
  v_digits text := regexp_replace(coalesce(p_value, ''), '[^0-9]', '', 'g');
  v_sum integer := 0;
  v_digit integer;
begin
  if v_digits !~ '^[0-9]{10}$' then return false; end if;
  for i in 1..10 loop
    v_digit := substring(v_digits from i for 1)::integer;
    if mod(i, 2) = 1 then
      v_digit := v_digit * 2;
      if v_digit > 9 then v_digit := v_digit - 9; end if;
    end if;
    v_sum := v_sum + v_digit;
  end loop;
  return mod(v_sum, 10) = 0;
end
$_$;
CREATE FUNCTION public.gridex_normalize_swedish_identity(p_value text, p_kind text, p_today date) RETURNS text
    LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
declare
  -- ECMAScript String.prototype.trim whitespace, as in the TypeScript twin.
  v_trim constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_raw text := btrim(coalesce(p_value, ''), v_trim);
  v_digits text := regexp_replace(v_raw, '[^0-9]', '', 'g');
  v_ten text;
  v_month integer;
  v_day integer;
  v_year integer;
  v_latest integer;
  v_person text;
begin
  if v_raw = '' or p_today is null or p_kind is null or p_kind not in ('person', 'organization') then
    return null;
  end if;
  -- Only digits, '-', '+' and spaces (space, NBSP, tab), starting and ending
  -- with a digit: a letter or a leading '+' makes the value invalid.
  if v_raw !~ ('^[0-9]([0-9+ ' || chr(160) || chr(9) || '-]*[0-9])?$') then
    return null;
  end if;

  if p_kind = 'organization' then
    v_ten := case when length(v_digits) = 12 and left(v_digits, 2) = '16' then substr(v_digits, 3) else v_digits end;
    if v_ten ~ '^[0-9]{10}$' and substr(v_ten, 3, 1)::integer >= 2 then
      return v_ten;
    end if;
    -- A sole trader's organisation number is the owner's personnummer: 10 digits.
    v_person := public.gridex_normalize_swedish_identity(v_raw, 'person', p_today);
    return substr(v_person, 3);
  end if;

  v_ten := case when length(v_digits) = 12 then substr(v_digits, 3) else v_digits end;
  if v_ten !~ '^[0-9]{10}$' then
    return null;
  end if;
  v_month := substr(v_ten, 3, 2)::integer;
  v_day := substr(v_ten, 5, 2)::integer;
  -- A samordningsnummer adds 60 to the birth day.
  if v_day > 60 then
    v_day := v_day - 60;
  end if;
  if v_month not between 1 and 12 or v_day < 1 then
    return null;
  end if;

  if length(v_digits) = 12 then
    -- 12 digits keep their century: 18, 19 or 20, and not after today.
    v_year := left(v_digits, 4)::integer;
    if v_year < 1800 then
      return null;
    end if;
    if v_day > extract(day from (make_date(v_year, v_month, 1) + interval '1 month' - interval '1 day')) then
      return null;
    end if;
    if make_date(v_year, v_month, v_day) > p_today then
      return null;
    end if;
    return v_digits;
  end if;

  if position('+' in v_raw) > 0 then
    -- '+' means the person has turned 100: the latest year ending in YY that
    -- is at most the current year minus 100.
    v_latest := extract(year from p_today)::integer - 100;
    v_year := v_latest - ((((v_latest - left(v_ten, 2)::integer) % 100) + 100) % 100);
  else
    -- Without '+' the person is under 100: the century that does not put the
    -- birth date after today.
    v_year := (extract(year from p_today)::integer / 100) * 100 + left(v_ten, 2)::integer;
    if v_day > extract(day from (make_date(v_year, v_month, 1) + interval '1 month' - interval '1 day')) then
      v_year := v_year - 100;
    elsif make_date(v_year, v_month, v_day) > p_today then
      v_year := v_year - 100;
    end if;
  end if;
  if v_day > extract(day from (make_date(v_year, v_month, 1) + interval '1 month' - interval '1 day')) then
    return null;
  end if;
  return v_year::text || substr(v_digits, 3);
end;
$_$;
