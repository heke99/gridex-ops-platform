select jsonb_build_object(
 'owner',(select distinct grid_owner_id from public.communication_routes where grid_owner_id is not null),'hash',(select source_sha256 from gridex_registry_import.route_market_current),
 'mailbox',(select to_jsonb(m) from public.ediel_mailboxes m),
 'registry',(select to_jsonb(r) from public.platform_actor_routes r),
 'profiles',(select jsonb_agg(p) from public.ediel_route_profiles p),
 'actors',(select jsonb_agg(a) from public.ediel_actor_settings a),
 'channels',(select jsonb_agg(c) from public.communication_routes c),
 'targets',(select jsonb_agg(data) from public.synthetic_candidates)
);
