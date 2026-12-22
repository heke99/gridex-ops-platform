-- Ellagen (1997:857) upphör 2027-01-01 och ersätts av elmarknadslagen (2026:1281), där samma krav
-- på flera betalningssätt står i 12 kap. 30 § (tidigare 9 kap. 29 §). Beskedet till personalen
-- nämner därför ingen paragraf. Regeln är oförändrad.
CREATE OR REPLACE FUNCTION public.gridex_company_activation_payment_methods_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
begin
  if coalesce((select cardinality(s.methods) from public.company_payment_method_settings s where s.company_id = new.id), 0) < 2 then
    raise exception using errcode = '23514',
      message = 'Bolaget kan inte tas i drift: välj minst två betalsätt under Bolagsinställningar, Betalsätt. Lagen kräver att en elleverantör erbjuder kunden flera betalningssätt.',
      detail = 'company_payment_methods_two_required';
  end if;
  return new;
end $function$;
