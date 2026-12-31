-- OPS-090: en hämtning av en bilaga läser bara den bilagan.
-- Svaret är en lista, så att servern ser om två delar har samma nummer.
-- Tomt svar betyder att brevet inte finns eller har bytt bolag sedan behörigheten prövades.
create function public.gridex_manual_mail_original_part_v1(p_message_id uuid, p_mime_part integer, p_company_id uuid)
returns jsonb language sql stable security invoker set search_path to 'pg_catalog' as $$
  select coalesce((select jsonb_agg(part.value order by part.ordinality)
    from jsonb_array_elements(case when jsonb_typeof(m.attachments) = 'array' then m.attachments else '[]'::jsonb end) with ordinality part
    where part.value->'mimePart' = to_jsonb(p_mime_part)), '[]'::jsonb)
  from public.manual_inbound_messages m
  where m.id = p_message_id and m.company_id is not distinct from p_company_id
$$;
comment on function public.gridex_manual_mail_original_part_v1(uuid, integer, uuid) is
  'En originalbilaga ur ett brev. Anroparen prövar behörighet, kontrollerar innehållet och loggar åtkomsten före svar.';
revoke all on function public.gridex_manual_mail_original_part_v1(uuid, integer, uuid) from public, anon, authenticated;
grant execute on function public.gridex_manual_mail_original_part_v1(uuid, integer, uuid) to service_role;
