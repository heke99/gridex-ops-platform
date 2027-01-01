-- OPS-016. One read snapshot. The platform operator must explicitly request all companies.
create function public.gridex_control_tower_counts_v1(p_company_id uuid, p_platform boolean, p_since timestamptz)
returns jsonb language sql stable security invoker set search_path = pg_catalog
as $$
  select case when p_since is not null and p_platform = (p_company_id is null) then
    (select jsonb_build_object(
      'totalMessages', count(*),
      'failedMessages', count(*) filter (where status='failed'),
      'inbound24h', count(*) filter (where direction='inbound' and created_at >= p_since),
      'sent24h', count(*) filter (where direction='outbound' and message_sent_at >= p_since),
      'queuedOutbound', count(*) filter (where direction='outbound' and status in ('draft','prepared','queued')),
      'outboundQueued', count(*) filter (where direction='outbound' and status in ('prepared','queued')),
      'productionQueued', count(*) filter (where environment='production' and direction='outbound' and status in ('prepared','queued')),
      'negativeAcks', count(*) filter (where ack_outcome in ('negative','rejected')),
      'missingContrl', count(*) filter (where requires_contrl and message_family <> 'CONTRL' and contrl_status in ('pending','failed','rejected')),
      'missingAperak', count(*) filter (where requires_aperak and message_family in ('PRODAT','UTILTS','UTILTS_ERR') and aperak_status in ('pending','failed','rejected')),
      'routeLessOutbound', count(*) filter (where direction='outbound' and communication_route_id is null and status in ('draft','prepared','queued','failed')),
      'failedPreflight', count(*) filter (where status='failed' and failure_reason ilike '%preflight%')
    ) from public.ediel_messages where p_platform or company_id=p_company_id)
    || (select jsonb_build_object(
      'failedEvents', count(*) filter (where event_type='failed' and created_at >= p_since),
      'duplicateBlocked', count(*) filter (where event_type='manual_note' and payload->'duplicateBlocked'='true'::jsonb
        and payload->'ackConflict' is distinct from 'true'::jsonb),
      'ackConflicts', count(*) filter (where event_type='manual_note' and payload->'ackConflict'='true'::jsonb)
    ) from public.ediel_message_events where (p_platform or company_id=p_company_id)
      and ((event_type='manual_note' and event_status in ('warning','error')) or (event_type='failed' and created_at>=p_since)))
    || (select jsonb_build_object(
      'enabledRouteProfiles', count(*) filter (where is_enabled),
      'disabledRouteProfiles', count(*) filter (where not is_enabled)
    ) from public.ediel_route_profiles where p_platform or company_id=p_company_id)
    || jsonb_build_object(
      'ackOverdue', (select count(*) from public.ediel_overdue_message_acks_v where p_platform or company_id=p_company_id),
      'unresolvedOutbound', (select count(*) from public.outbound_requests where (p_platform or company_id=p_company_id) and channel_type='unresolved'),
      'unresolvedEdielItems', (select count(*) from public.ediel_unresolved_items where (p_platform or company_id=p_company_id) and status in ('open','manual_review')),
      'activeActorSettings', (select count(*) from public.ediel_actor_settings where (p_platform or company_id=p_company_id) and is_active),
      'activeRules', (select count(*) from public.ediel_message_rules where (p_platform or company_id=p_company_id) and is_active),
      'activeMailboxes', (select count(*) from public.ediel_mailboxes where (p_platform or company_id=p_company_id) and is_active)
    )
  end
$$;
revoke all on function public.gridex_control_tower_counts_v1(uuid,boolean,timestamptz) from public, anon, authenticated;
grant execute on function public.gridex_control_tower_counts_v1(uuid,boolean,timestamptz) to service_role;
