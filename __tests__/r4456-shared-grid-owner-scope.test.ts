// r4456: 24.11
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { id, quietly } from './helpers/supplyReceptionStack'

// Every new reader requires an explicit classification. A platform operation
// has no tenant selector and must never be treated as a tenant write path.
// These routines may update the shared register, never a company's own row.
const register = [
  'gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1',
  'gridex_registry_import.batch_plan_verified_grid_owner_group_v1',
  'gridex_registry_import.link_verified_grid_owner_sources_v1',
  'gridex_registry_import.refresh_grid_owners_v1',
  // Settle shared owners against the published registry file; every owner they pick has no company.
  'gridex_registry_import.registry_electricity_owners_v1',
  'gridex_registry_import.registry_owner_inputs_v1',
  'gridex_registry_import.registry_owner_recheck_v1',
  'gridex_registry_import.registry_owner_work_v1',
  'gridex_registry_import.reviewed_owners_with_history_v1',
  'gridex_registry_import.verified_grid_owner_group_v1',
  'public.ediel_settle_registry_grid_owners_v1',
  'public.ediel_verify_registry_grid_owner_v1',
  'public.ediel_verify_imported_grid_owners_v1',
  'public.gridex_backfill_grid_owner_verification',
  'public.gridex_complete_grid_owner_readiness',
  'public.gridex_confirm_safe_blank_route_subaddresses',
]
const platform = [
  // Reads shared and company-specific owners to detect collisions before a global import.
  'gridex_registry_import.review_snapshot_core_v1',
  'gridex_registry_import.owner_state_v1',
  // Holds the register lock and leaves every owner read and write to the shared-register routines.
  'gridex_registry_import.commit_registry_write_v1',
  ...register,
  // Reads only the shared owner that the registry verification just returned. Only the server may call it.
  'public.ediel_recheck_registry_grid_owners_v1',
  // Moves grid areas on the shared map from a reviewed list. Reads only the owner the map points to and writes no owner row.
  'public.ediel_settle_registry_grid_areas_v1',
  // Only prefers a company without own rows about the receiver; every read is bound to that company.
  'public.ediel_recipient_check_next_v1',
  'public.gridex_audit_critical_row_change',
  'public.gridex_ops_health_checks',
  'public.gridex_approve_grid_owner_termination_notice_channel_v1',
  'public.gridex_confirm_grid_owner_empty_subaddress',
  'public.gridex_guard_grid_owner_contact_channel_v1',
  'public.gridex_platform_dashboard_summary_v1',
  'public.gridex_reconcile_grid_owner_mappings_v1',
]
// These two callers lock the register. Their reader checks the shared or tenant-specific owner.
const delegated = [
  'public.ediel_release_utilts_route_v1',
  'public.gridex_materialize_company_operational_routes',
]
// These private routines hold the register lock and delegate the owner
// lookup to a specific company's current, published electricity route.
const published = [
  'gridex_registry_import.require_published_dispatch_v1',
  'gridex_certificate_trust.registry_ca_evidence_v1',
]
// The same binding for the two superadmin operations that only the server may call.
const routeMoves = ['public.ediel_certificate_route_move_v1', 'public.ediel_certificate_route_reviews_v1']
const publishedRecipients = [
  'public.ediel_registry_recipient_lookup_v1',
  // Holds the body of ediel_registry_recipient_preview_v1 since 20270120680629.
  'gridex_certificate_trust.recipient_rows_v1',
]
// Reads only the owner that one of the company's own points names, to compare its Ediel id with the sender.
const ownPoint = ['gridex_e66_intake.sender_basis_v1']
const scoped = [
  'gridex_ediel_readiness.own_references_v1',
  'gridex_certificate_trust.platform_recipient_routes_v1',
  'gridex_ediel_readiness.legacy_grid_owner_utilts_source_v1',
  'gridex_ediel_readiness.verified_grid_owner_switch_targets_v1',
  'public.ediel_verified_grid_owner_switch_v1',
  'public.ediel_verified_intake_grid_owners_v1',
  'gridex_ediel_readiness.guard_prepared_grid_owner_activation_v1',
  'gridex_ediel_readiness.verified_grid_owner_binding_v1',
  'gridex_ediel_readiness.verified_grid_owner_targets_v1',
  'public.ediel_open_verified_grid_owner_route_v1',
  'gridex_received_sources.owner_rows_match',
  'gridex_ediel_ack_replay.create_scope_v2',
  'gridex_ediel_ack_replay.create_v1',
  'gridex_bilateral_prodat.scope_v1',
  'gridex_e66_intake.separate_peak_review_v1',
  'gridex_prodat_object_batch.require_wire_projection_v1',
  'gridex_received_sources.document_reference_facts_v1',
  'gridex_regulated_supply.receive_production_v1',
  'gridex_regulated_supply.scope_v1',
  'gridex_service_permission.verified_route_v1',
  'gridex_utilts_binding.area_owner_ids_v1',
  'gridex_utilts_binding.dgi_e73_binding_v1',
  'gridex_utilts_binding.lock_attribution_v1',
  'public.customer_protected_identities_company_check_v1',
  'public.gridex_approve_bilateral_prodat_agreement_v1',
  'public.gridex_assert_verified_site_owner_for_manual_outbox',
  'public.gridex_bind_protected_identity_v1',
  'public.gridex_complete_termination_grid_notice_v2',
  'public.gridex_confirm_grid_owner_party_v1',
  'public.ediel_record_initial_meter_exchange_v1',
  'public.gridex_energy_sharing_own_points_v1',
  'public.gridex_last_resort_lookup_v1',
  'public.gridex_last_resort_open_case_v1',
  'public.gridex_last_resort_read_v1',
  'public.gridex_last_resort_register_source_v1',
  'public.gridex_last_resort_roles_v1',
  'public.gridex_last_resort_set_role_v1',
  'public.gridex_last_resort_source_json_v1',
  'public.gridex_last_resort_takeover_v1',
  'public.gridex_last_resort_update_case_v1',
  'public.gridex_list_bilateral_prodat_agreements_v1',
  'public.gridex_list_customer_operation_events',
  'public.gridex_manual_grid_owner_source_current_v2',
  'public.gridex_metering_period_scope_v1',
  'public.gridex_producer_mandate_basis_v1',
  'public.gridex_read_protected_identities_v1',
  'public.gridex_rebuild_company_analytics_month',
  'public.gridex_record_supplier_termination_withdrawal_v1',
  'public.gridex_register_bilateral_prodat_agreement_v1',
  'public.gridex_register_e66_av10_terms_v1',
  'public.gridex_sharing_start_basis_v1',
  'public.last_resort_request_role_v1',
]
let db: PGlite
const catalog = async () =>
  (
    await db.query<{ name: string; body: string }>(`
  select n.nspname||'.'||p.proname as name,p.prosrc as body
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where p.prokind='f' and p.prosrc ~* '\\mgrid_owners\\M'
  and (p.prosrc ~* '\\mcompany_id\\M' or p.prosrc ~* '\\mp_company_id\\M')
  order by 1
`)
  ).rows
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120637001_ack_shared_grid_owner')
  await applyForwardMigration(db, '20270120640001_shared_grid_owner_scope')
  await applyForwardMigration(db, '20270120679084_verified_grid_owner_routes')
  await applyForwardMigration(db, '20270120679086_verified_grid_owner_source')
  await applyForwardMigration(db, '20270120679087_verified_grid_owner_link')
  await applyForwardMigration(db, '20270120679088_verified_grid_owner_switch')
  await applyForwardMigration(db, '20270120679089_verify_imported_grid_owners')
  await applyForwardMigration(db, '20270120679090_verified_intake_grid_owners')
  await applyForwardMigration(db, '20270120679242_registry_publication')
  await applyForwardMigration(db, '20270120679243_ca_root_decisions')
  await applyForwardMigration(db, '20270120679244_ca_root_decision_rpc')
  await applyForwardMigration(db, '20270120679245_ca_recipient_review')
  await applyForwardMigration(db, '20270120679246_registry_approved_source')
  await applyForwardMigration(db, '20270120679247_registry_published_route')
  await applyForwardMigration(db, '20270120679249_registry_write_preview')
  await applyForwardMigration(db, '20270120679254_registry_owner_state')
  await applyForwardMigration(db, '20270120679259_registry_dispatch')
  await applyForwardMigration(db, '20270120679260_registry_ca_guard')
  await applyForwardMigration(db, '20270120679262_registry_ca_evidence')
}, 300000)
afterAll(async () => {
  await db?.close()
})
it('never returns private or test rows in a shared owner comparison', async () => {
  const name = 'gridex_registry_import.owner_state_v1'
  const readers = (await catalog()).filter(row => row.name === name)
  expect(readers).toHaveLength(1)
  expect(readers[0].body).toMatch(/g\.company_id IS NULL AND g\.environment='production'/i)
  const grants = await db.query(`select rolname, has_function_privilege(oid, $1::regprocedure, 'execute') as allowed
    from pg_roles where rolname in ('anon','authenticated','service_role') order by rolname`, [name + '(jsonb)'])
  expect(grants.rows).toEqual(['anon', 'authenticated', 'service_role'].map(rolname => ({ rolname, allowed: false })))
  await db.exec('begin')
  try {
    await quietly(
      db,
      `insert into public.grid_owners(id,company_id,environment,name,owner_code,ediel_id) values
        ('${id(781)}',null,'test','hidden-test-owner','TEST70101','70101'),
        ('${id(782)}','${other}','production','hidden-private-owner','PRIV70102','70102'),
        ('${id(783)}',null,'production','shared-owner','EL70103','70103')`,
    )
    const request = ['70101', '70102', '70103'].map(edielId => ({ market: 'EL', roles: ['grid_owner'], edielId }))
    const result = await db.query<{ evidence: { owners: unknown; existing: unknown; rowHashes: Record<string, string> } }>(
      'select gridex_registry_import.owner_state_v1($1) as evidence',
      [JSON.stringify(request)],
    )
    const { owners, existing, rowHashes } = result.rows[0].evidence
    expect(owners).toEqual({ '70103': [expect.objectContaining({ name: 'shared-owner', edielId: '70103' })] })
    expect(existing).toEqual({ [id(783)]: '70103' })
    expect(Object.keys(rowHashes)).toEqual(['70103'])
    expect(JSON.stringify(result.rows)).not.toContain('hidden-test-owner')
    expect(JSON.stringify(result.rows)).not.toContain('hidden-private-owner')
  } finally { await db.exec('rollback') }
})

it('limits the collision check to an internal read for a current superadmin', async () => {
  const name = 'gridex_registry_import.review_snapshot_core_v1'
  const readers = (await catalog()).filter(row => row.name === name)
  expect(readers).toHaveLength(1)
  const body = readers[0].body
  expect(body).toMatch(/BEGIN\s+PERFORM gridex_registry_import\.require_preview_admin_v1\(p_actor_user_id\);/i)
  expect(body).toMatch(/FROM public\.grid_owners\b/i)
  expect(body).not.toMatch(/\b(?:insert|update|delete|merge|truncate|execute|copy)\b/i)
  const grants = await db.query(`select rolname, has_function_privilege(oid, $1::regprocedure, 'execute') as allowed
    from pg_roles where rolname in ('anon','authenticated','service_role') order by rolname`, [name + '(uuid)'])
  expect(grants.rows).toEqual(['anon', 'authenticated', 'service_role'].map(rolname => ({ rolname, allowed: false })))
})

it('binds both private registry checks to the same company, owner, route and publication', async () => {
  const readers = (await catalog()).filter(row => published.includes(row.name))
  expect(readers.map(row => row.name)).toEqual([...published].sort())
  for (const { name, body } of readers) {
    expect(body, name).toMatch(/lock table public\.grid_owners\b/i)
    expect(body, name).not.toMatch(/\b(?:from|join)\s+(?:public\.)?grid_owners\b/i)
    const sql = body.replace(/\s+/g, '')
    if (name === 'gridex_registry_import.require_published_dispatch_v1') {
      expect(sql).toContain('FROMpublic.ediel_messagesWHEREcompany_id=p_companyANDid=p_messageFORSHARE')
      expect(sql).toContain('p.company_id=r.company_idANDp.communication_route_id=r.id')
      expect(sql).toContain('WHEREr.company_id=p_companyANDr.id=m.communication_route_idANDp.id=m.route_profile_id')
      expect(sql).toContain('WHEREx.company_id=p_companyANDx.route_profile_id=p.idANDx.active')
      expect(sql).toContain('gridex_registry_import.published_route_hold_v1(p_company,registry,owner_id,plan)')
    } else {
      expect(sql).toContain("company:=(p_scope->>'companyId')::uuid")
      expect(sql).toContain('gridex_registry_import.published_route_hold_v1(company,path_id,owner_id_arg,plan)')
      expect(sql).toContain('gridex_certificate_trust.platform_recipient_routes_v1(receiver,company)')
      expect(sql).toContain('WHEREx.route_id=path_idANDx.owner_id=owner_id_argANDx.family=family_arg')
      expect(sql).toContain("WHEREc.company_idISNULLANDc.scope='platform_shared'ANDc.environment='production'")
      expect(sql).toContain('gridex_certificate_trust.recipient_revocation_known_v1(company,c)ISFALSE')
    }
    const signature = name + (name === 'gridex_registry_import.require_published_dispatch_v1' ? '(uuid,uuid)' : '(jsonb)')
    const { rows } = await db.query(`select r.rolname as role, p.prosecdef as definer,
      has_function_privilege(r.oid,p.oid,'execute') as allowed
      from pg_roles r cross join pg_proc p where p.oid=$1::regprocedure
      and r.rolname in ('anon','authenticated','service_role') order by r.rolname`, [signature])
    expect(rows, name).toEqual(['anon', 'authenticated', 'service_role'].map(role => ({ role, definer: false, allowed: false })))
  }
  const route = await db.query<{ body: string }>(`select prosrc as body from pg_proc
    where oid='gridex_registry_import.published_route_hold_v1(uuid,uuid,uuid,uuid)'::regprocedure`)
  const binding = route.rows[0].body.replace(/\s+/g, '')
  expect(binding).toContain("gridex_certificate_trust.platform_recipient_routes_v1(q->>'legalEdielId',p_company_id)")
  expect(binding).toContain('WHEREx.route_id=p_route_idANDx.owner_id=p_owner_id')
})

it('binds both recipient operations to a current superadmin and the selected company', async () => {
  const readers = (await catalog()).filter(row => publishedRecipients.includes(row.name))
  expect(readers.map(row => row.name)).toEqual([...publishedRecipients].sort())
  for (const { name, body } of readers) {
    const lookup = name === 'public.ediel_registry_recipient_lookup_v1'
    expect(body, name).toMatch(/BEGIN\s+PERFORM gridex_certificate_trust\.lock_ca_root_v1\(p_actor_user_id\);/i)
    expect(body, name).toMatch(/lock table public\.grid_owners\b/i)
    expect(body, name).not.toMatch(/\b(?:from|join|update|into)\s+(?:only\s+)?(?:public\.)?grid_owners\b/i)
    const sql = body.replace(/\s+/g, '')
    const receiver = lookup ? 'p_receiver' : 'receiver'
    // Once before the register lock and once after it.
    expect(sql.split(`gridex_certificate_trust.platform_recipient_routes_v1(${receiver},p_company_id)`), name).toHaveLength(3)
    expect(sql.split('platform_recipient_routes_v1('), name).toHaveLength(3)
    expect(sql).toContain(lookup
      ? 'gridex_registry_import.published_route_hold_v1(p_company_id,p_route_id,hit.owner_id,hit.plan_id)'
      : 'gridex_registry_import.published_route_hold_v1(p_company_id,matches.route_id,matches.owner_id,')
    expect(sql).toContain(lookup
      ? 'x.owner_id=pinned_ownerANDs.plan_id=pinned_plan'
      : 'x.route_id=matches.route_idANDx.actor_id=matches.actor_idANDx.owner_id=matches.owner_id')
    expect(sql).toContain("c.id=p_company_idANDc.status='active'ANDc.is_activeANDNOTc.is_paused")
    // 680222 moved the certificate filter to the shared, private recipient reader.
    expect(sql).toContain(`gridex_certificate_trust.existing_recipient_v1(${receiver},p_company_id)`)
    const delegatedFilter = await db.query<{ body: string }>(`select prosrc as body from pg_proc
      where oid='gridex_certificate_trust.existing_recipient_v1(text,uuid)'::regprocedure`)
    expect(delegatedFilter.rows[0].body.replace(/\s+/g, '')).toContain('(c.company_idISNULLORc.company_id=p_company)')
    const { rows } = await db.query(`select r.rolname as role, p.prosecdef as definer,
      has_function_privilege(r.oid,p.oid,'execute') as allowed
      from pg_roles r cross join pg_proc p where p.oid=$1::regprocedure
      and r.rolname in ('anon','authenticated','service_role') order by r.rolname`,
    [name + (lookup ? '(uuid,uuid,uuid,text,uuid)' : '(uuid,uuid,uuid,integer,integer)')])
    // The rows are private. Only the two operations below may reach them, and only for the server.
    expect(rows, name).toEqual(['anon', 'authenticated', 'service_role'].map(role => ({ role, definer: lookup, allowed: lookup && role === 'service_role' })))
  }
  for (const [signature, call] of [
    ['public.ediel_registry_recipient_preview_v1(uuid,uuid,uuid,integer)', 'RETURN gridex_certificate_trust.recipient_rows_v1(p_actor_user_id,p_company_id,p_plan_id,p_offset,8);'],
    ['public.ediel_registry_recipient_row_v1(uuid,uuid,text)', 'block:=gridex_certificate_trust.recipient_rows_v1(p_actor_user_id,p_company_id,plan,place,1);'],
  ]) {
    const { rows } = await db.query<{ role: string; definer: boolean; allowed: boolean; body: string }>(`select r.rolname as role, p.prosecdef as definer,
      has_function_privilege(r.oid,p.oid,'execute') as allowed, p.prosrc as body
      from pg_roles r cross join pg_proc p where p.oid=$1::regprocedure
      and r.rolname in ('anon','authenticated','service_role') order by r.rolname`, [signature])
    expect(rows.map(({ role, definer, allowed }) => ({ role, definer, allowed })), signature)
      .toEqual(['anon', 'authenticated', 'service_role'].map(role => ({ role, definer: true, allowed: role === 'service_role' })))
    expect(rows[0].body.split('recipient_rows_v1('), signature).toHaveLength(2)
    expect(rows[0].body, signature).toContain(call)
  }
})

it('requires a current superadmin, a company-scoped route and shared owners for certificate changes', async () => {
  const routines = (await catalog()).filter(row => routeMoves.includes(row.name))
  expect(routines.map(row => row.name)).toEqual(routeMoves)
  for (const { name, body } of routines) {
    const move = name.endsWith('_move_v1')
    const sql = body.replace(/\s+/g, '')
    expect(sql).toContain('PERFORMgridex_certificate_trust.lock_ca_root_v1(p_actor_user_id)')
    expect(sql.indexOf('lock_ca_root_v1')).toBeLessThan(sql.indexOf('public.grid_owners'))
    expect(sql).toContain(`gridex_certificate_trust.certificate_route_move_state_v1(p_company_id,${move ? 'p_receiver' : 'item.receiver'})`)
    if (move) {
      expect(sql).toContain('LOCKTABLEpublic.platform_actor_routes,public.grid_ownersINSHAREMODENOWAIT')
      expect(body).not.toMatch(/\b(?:from|join|update|into)\s+(?:only\s+)?(?:public\.)?grid_owners\b/i)
      expect(sql).toContain("IFstate->>'key'ISDISTINCTFROMp_keyTHENRAISE")
    } else {
      expect(sql).toContain('IFp_company_idISNULLTHENRETURNNULL')
      expect(body.match(/\bpublic\.grid_owners\b/g)).toHaveLength(2)
      for (const alias of ['g', 'x']) expect(sql).toContain(`${alias}.company_idISNULLAND${alias}.environment='production'`)
    }
    const { rows } = await db.query(`select r.rolname as role,p.prosecdef as definer,
      has_function_privilege(r.oid,p.oid,'execute') as allowed
      from pg_roles r cross join pg_proc p where p.oid=$1::regprocedure
      and r.rolname in ('anon','authenticated','service_role') order by r.rolname`,
    [name + (move ? '(uuid,uuid,text,text)' : '(uuid,uuid)')])
    expect(rows).toEqual(['anon', 'authenticated', 'service_role'].map(role => ({ role, definer: true, allowed: role === 'service_role' })))
  }
  const state = await db.query<{ body: string }>(`select prosrc as body from pg_proc
    where oid='gridex_certificate_trust.certificate_route_move_state_v1(uuid,text)'::regprocedure`)
  const sql = state.rows[0].body.replace(/\s+/g, '')
  expect(sql).toContain('gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company)')
  expect(sql).toContain('gridex_registry_import.published_route_hold_v1(p_company,hit.route_id,hit.owner_id,plan)')
})

it('keeps the reviewed batch and its commit private and inside the shared register', async () => {
  const rows = await catalog()
  const compact = (name: string) => {
    const found = rows.filter(row => row.name === name)
    expect(found, name).toHaveLength(1)
    return found[0].body.replace(/\s+/g, '')
  }
  const signatures = {
    'gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1': '(uuid,uuid,jsonb)',
    'gridex_registry_import.batch_plan_verified_grid_owner_group_v1': '(public.grid_owners)',
    'gridex_registry_import.commit_registry_write_v1': '(uuid,uuid,jsonb,jsonb,text)',
    'gridex_registry_import.reviewed_owners_with_history_v1': '(uuid,uuid,boolean,text)',
  }
  for (const [name, args] of Object.entries(signatures)) {
    const grants = await db.query(`select r.rolname as role, p.prosecdef as definer,
      has_function_privilege(r.oid,p.oid,'execute') as allowed
      from pg_roles r cross join pg_proc p where p.oid=$1::regprocedure
      and r.rolname in ('anon','authenticated','service_role') order by r.rolname`, [name + args])
    expect(grants.rows, name).toEqual(['anon', 'authenticated', 'service_role'].map(role => ({ role, definer: false, allowed: false })))
  }

  const verify = compact('gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1')
  expect(verify).toContain('public.canonical_actor_is_platform_admin(p_actor_user_id)ISNOTTRUE')
  expect(verify).toContain("SELECTarray_agg(x.id)INTOownersFROMpublic.grid_ownersxWHEREx.company_idISNULLANDx.environment='production'AND")
  expect(verify).toContain('SELECT*INTOSTRICTgFROMpublic.grid_ownersWHEREid=owners[1]FORUPDATE')
  expect(verify).toMatch(/INSERTINTOpublic\.grid_owners\(company_id,environment,[^)]*\)VALUES\(NULL,'production',/)
  expect(verify.match(/UPDATEpublic\.grid_owners/g)).toHaveLength(2)
  expect(verify).toContain("WHEREid=g.idANDcompany_idISNULLANDenvironment='production'ANDediel_id=legal;")
  expect(verify).toContain("fresh_g.platform_market_actor_id=p_actor_idANDfresh_g.company_idISNULLANDfresh_g.environment='production';")
  expect(verify).not.toMatch(/DELETEFROMpublic\.grid_owners/i)

  // Counts company rows only to prove that the group has one shared owner; returns true or false.
  const group = compact('gridex_registry_import.batch_plan_verified_grid_owner_group_v1')
  const original = compact('gridex_registry_import.verified_grid_owner_group_v1')
  expect(group.replace(/^BEGINRETURN/, 'SELECT').replace(/;END$/, '')).toBe(original)

  const reviewed = compact('gridex_registry_import.reviewed_owners_with_history_v1')
  expect(reviewed).toContain('public.canonical_actor_is_platform_admin(p_actor_user_id)ISNOTTRUE')
  const reads = reviewed.split('FROMpublic.grid_owners').slice(1)
  expect(reads).toHaveLength(4)
  for (const read of reads) expect(read).toMatch(/^gWHERE(?:g\.company_idISNULLANDg\.environment='production'|g\.id=\(outcome->>'gridOwnerId'\)::uuidANDg\.company_idISNULL)AND/)
  expect(reviewed).not.toMatch(/(?:UPDATE|INTO|DELETEFROM)public\.grid_owners/i)

  const commit = compact('gridex_registry_import.commit_registry_write_v1')
  expect(commit).toContain('gridex_registry_import.require_preview_admin_v1(p_actor)')
  expect(commit).toContain('public.canonical_actor_is_platform_admin(p_actor)ISNOTTRUE')
  expect(commit).toContain('gridex_registry_import.owner_state_v1(p_records)')
  // The lock is the only direct use of the table.
  const source = rows.find(row => row.name === 'gridex_registry_import.commit_registry_write_v1')!.body
  expect(source.match(/\bgrid_owners\b/gi)).toHaveLength(1)
  expect(commit).toContain('LOCKTABLEpublic.grid_ownersINSHAREROWEXCLUSIVEMODE')
  expect(commit).toMatch(/INSERTINTOpublic\.audit_logs\(company_id,actor_user_id,[^)]*\)VALUES\(NULL,p_actor,/)
  expect(commit.match(/company_id/gi)).toHaveLength(1)
})

it('lists every company-scoped grid owner reader and requires an explicit shared branch', async () => {
  const rows = await catalog()
  expect(rows.map((r) => r.name).filter((n) => !platform.includes(n))).toEqual([...scoped, ...ownPoint, ...delegated, ...published, ...publishedRecipients, ...routeMoves].sort())
  expect(rows.map((r) => r.name).filter((n) => register.includes(n))).toEqual([...register].sort())
  const verified = rows.find(row => row.name === 'gridex_service_permission.verified_route_v1')?.body.replace(/\s+/g, '')
  expect(verified).toContain('(g.company_id=p_company_idORg.company_idISNULL)')
  expect(verified).toContain('g.company_idISNOTNULLORNOTEXISTS(SELECTFROMpublic.grid_ownerslocal_ownerWHERElocal_owner.company_id=p_company_id')
  const next = rows.find(row => row.name === 'public.ediel_recipient_check_next_v1')!.body
  expect(next.match(/\bgrid_owners\b/g)).toHaveLength(1)
  expect(next).toContain('EXISTS(SELECT FROM public.grid_owners g WHERE g.company_id=c.id AND (')
  for (const name of ownPoint) {
    const body = rows.find(row => row.name === name)!.body
    expect(body.match(/\bpublic\.grid_owners\b/g), name).toHaveLength(1)
    expect(body, name).toContain('FROM public.metering_points p LEFT JOIN public.grid_owners g ON g.id=p.grid_owner_id WHERE (p.company_id,p.id)=(p_company,p_point)')
  }
  for (const name of delegated) {
    const body = rows.find(row => row.name === name)?.body
    expect(body, name).toMatch(/lock table public\.grid_owners\b/i)
    expect(body, name).not.toMatch(/\b(?:from|join)\s+(?:public\.)?grid_owners\b/i)
    const company = name === 'public.ediel_release_utilts_route_v1' ? 'p_company_id' : 'r.company_id'
    expect(body?.replace(/\s+/g, ''), name).toContain(`gridex_ediel_readiness.legacy_grid_owner_utilts_source_v1(${company},r.grid_owner_id,`)
  }
  for (const { name, body } of rows)
    if (scoped.includes(name) || register.includes(name)) {
      expect(body, name).toMatch(/\bcompany_id\s+is\s+null\b/i)
    }
})
const own = id(770),
  other = id(771),
  customer = id(772)
const claim = (owner: string) =>
  db.query(`select gridex_utilts_binding.lock_attribution_v1($1,$2,false)`, [
    own,
    JSON.stringify({ capability: 'write', customerId: customer, gridOwnerId: owner }),
  ])
const area = async (env = 'test') =>
  (
    await db.query<{ ids: string[] }>(
      `
 select gridex_utilts_binding.area_owner_ids_v1($1,$2,$3) ids`,
      [
        own,
        env,
        JSON.stringify({ periodStart: '2027-01-02T00:00:00Z', periodEnd: '2027-01-03T00:00:00Z', areas: ['TST'] }),
      ],
    )
  ).rows[0].ids
it('retains the exact point owner, ignores foreign and other-environment candidates, stops on ties', async () => {
  await quietly(
    db,
    `insert into customers(id,company_id,customer_number,name) values('${customer}','${own}','TST','Test');
    insert into grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code) values
    ('${id(773)}',null,'Shared','41004','test',true,'active','TST'),
    ('${id(774)}','${other}','Other','41005','test',true,'active','TST'),
    ('${id(775)}','${own}','Production','41006','production',true,'active','TST')`,
  )
  await claim(id(773))
  await expect(claim(id(774))).rejects.toThrow('utilts_consumption_grid_owner_changed')
  await expect(claim(id(779))).rejects.toThrow('utilts_consumption_grid_owner_changed')
  expect(await area()).toEqual(['41004'])
  expect(await area('production')).toEqual(['41006'])
  const add = async (n: number, company: string) =>
    quietly(
      db,
      `insert into grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code)
    values ('${id(n)}',${company},'Candidate ${n}','41${n}','test',true,'active','TST')`,
    )
  await add(776, 'null')
  expect(await area()).toEqual([])
  await add(777, "'" + own + "'")
  await claim(id(777))
  expect(await area()).toEqual(['41777'])
  await add(778, "'" + own + "'")
  expect(await area()).toEqual([])
})
