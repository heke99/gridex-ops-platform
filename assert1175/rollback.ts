// Bara i det nätspärrade PGlite-provet med syntetiska mottagare. Kör
// efter installationen av läsare, skrivare och samtidighetsvillkor.
async function assertSwitchRollback1175(x: { id: string; owner: string; route: string }) {
  expect(db).toBeInstanceOf((await import('@electric-sql/pglite')).PGlite)
  const target = await candidates(A.company, null)
  expect(target).toHaveLength(1)
  expect(target[0]).toMatchObject({
    live: true, company: A.company, owner: x.owner, registry: x.route, receiver: x.id,
    role: 'supplier', family: 'PRODAT', code: 'Z03', prepared: null, version: null,
    materialized: false, application: null,
  })

  // Läs både kopplingar och innehåll. Även en fristående ny kanal,
  // historikrad eller loggrad ska synas om återställningen uteblir.
  const peers = () => rows<{ role: string; profile: string; channel: string; mapping: string; version: number }>(`
    select case when p.message_code='Z01' and p.application_reference='23-DDQ-PRODAT'
                        and cr.route_scope='customer_masterdata' then 'Z01'
                when (p.message_code is null or p.message_code='Z13') and p.application_reference='23-DGI-PRODAT'
                        and cr.route_scope='metering_access' then 'DGI' else 'unexpected' end as role,
           p.id profile, cr.id channel, m.id mapping, p.route_version version
      from public.ediel_route_profiles p
      join public.communication_routes cr on cr.company_id=p.company_id and cr.id=p.communication_route_id and cr.is_active
      join public.company_market_party_routes m on m.company_id=p.company_id and m.route_profile_id=p.id
       and m.communication_route_id=cr.id and m.active and m.platform_actor_route_id=$3
     where p.company_id=$1 and p.receiver_ediel_id=$2 and p.message_family='PRODAT'
       and p.environment='production' and p.production_mode='live' and p.is_production_ready and p.is_active and p.is_enabled
     order by p.application_reference,p.id`, [A.company, x.id, x.route])
  const tables = [
    'ediel_route_profiles', 'communication_routes', 'company_market_party_routes',
    'ediel_route_history', 'audit_logs', 'ediel_configuration_snapshots', 'ediel_go_live_events',
    'ediel_production_state', 'ediel_send_locks', 'company_provisioning_jobs',
    'ediel_messages', 'ediel_outbox', 'outbound_requests', 'tenant_email_outbox', 'manual_email_outbox',
  ]
  const observe = () => rows(tables.map(name => `
    select '${name}' as relation_name, count(*)::int as n,
      encode(sha256(convert_to(coalesce(string_agg(digest, '' order by digest),''),'UTF8')),'hex') as content
    from (select encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') digest from public.${name} r) all_rows
  `).join(' union all ') + ' order by relation_name')
  const baseline = await peers()
  expect(baseline.map(r => r.role)).toEqual(['Z01', 'DGI'])
  for (const { role, ...identity } of baseline) {
    expect(identity.version).toBeGreaterThan(0)
    expect(target[0]['sibling' + role]).toEqual(identity)
  }
  const original = () => rows(`select encode(sha256(convert_to(pg_get_functiondef(
    'public.ediel_verified_grid_owner_switch_v1(uuid,uuid)'::regprocedure),'UTF8')),'hex') as definition`)
  const definition = await original()
  const before = await observe()

  await db.exec('savepoint switch_1175')
  try {
    // nextval ligger kvar efter skrivarens interna GX084. Sekvensen skapas
    // efter den yttre återställningspunkten och försvinner med den.
    await db.exec(`
      create temporary sequence switch_observed_1175;
      create or replace function public.ediel_verified_grid_owner_switch_v1(p_company_id uuid, p_grid_owner_id uuid)
      returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $test1175$
      begin
        if (select count(*) from public.ediel_route_profiles p
            join public.communication_routes cr on cr.company_id=p.company_id and cr.id=p.communication_route_id
            join public.company_market_party_routes m on m.company_id=p.company_id and m.route_profile_id=p.id
             and m.communication_route_id=cr.id and m.active and m.message_code='Z03'
            join public.audit_logs al on al.company_id=p.company_id and al.entity_type='ediel_route_profile'
             and al.entity_id=p.id::text and al.action='verified_grid_owner_route_opened'
             and al.metadata->>'preparedVersion'=p.route_version::text
             and al.metadata->>'communicationRouteId'=cr.id::text and al.metadata->>'mappingId'=m.id::text
             and al.metadata->>'platformActorRouteId'=m.platform_actor_route_id::text
           where p.company_id=p_company_id and cr.grid_owner_id=p_grid_owner_id and cr.route_scope='supplier_switch'
             and p.message_family='PRODAT' and p.message_code='Z03' and p.production_mode='live'
             and p.is_production_ready and p.application_reference='23-DDQ-PRODAT'
             and cr.is_active and p.tls_required and p.encryption_mode='smime') <> 1
        then raise exception 'expected_one_pending_switch_and_audit'; end if;
        perform nextval('pg_temp.switch_observed_1175'::regclass);
        return null;
      end $test1175$;
    `)
    const result = await sync({ companyId: A.company })
    expect(result).toMatchObject({ prepared: 0, opened: 0, held: 1, failed: 0, remaining: 0 })
    expect(await rows('select last_value::int as visits, is_called from pg_temp.switch_observed_1175'))
      .toEqual([{ visits: 1, is_called: true }])
    // Viktigt att läsa innan ROLLBACK TO. Annars kan ett skrivfel döljas.
    expect(await peers()).toEqual(baseline)
    expect(await observe()).toEqual(before)
  } finally {
    await db.exec('rollback to savepoint switch_1175; release savepoint switch_1175')
  }
  expect(await original()).toEqual(definition)
  expect(await peers()).toEqual(baseline)
  expect(await observe()).toEqual(before)
  expect(await candidates(A.company, null)).toEqual(target)
}
