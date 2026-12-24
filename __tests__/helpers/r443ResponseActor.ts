import type { PGlite } from '@electric-sql/pglite'
import { functionDdl, tableDdl } from './canonicalPgliteSchema'

export const responseActor = '30000000-0000-4000-8000-000000000033'

const authority = [
  'public.companies', 'public.company_capabilities', 'public.user_profiles', 'public.company_memberships',
  'public.permissions', 'public.user_permissions', 'public.user_permission_overrides',
  'public.user_roles', 'public.roles', 'public.role_permissions', 'gridex_ediel_technical_ack.sources',
].map(tableDdl).join('\n')

export async function installResponseActor(db: PGlite, company: string) {
  await db.exec(`create schema auth; create schema gridex_bilateral_customer_sources;
    create schema gridex_ediel_responses; create schema gridex_ediel_technical_ack;
    create schema gridex_ediel_ack_replay; create schema gridex_service_administration;
    create table auth.users(id uuid,deleted_at timestamptz,banned_until timestamptz);
    ${functionDdl('public.gridex_normalize_org_number')}
    ${functionDdl('public.gridex_new_external_tenant_reference')}
    ${authority}`)

  // These relations only participate in the graph lock. No role, grant or actor verdict is stubbed.
  for (const name of [
    'public.admin_users', 'public.tenant_actor_identifiers', 'public.tenant_actor_roles',
    'public.tenant_ediel_profiles', 'public.tenant_counterparty_relations', 'public.platform_actor_identifiers',
    'public.ediel_service_assignments', 'public.ediel_service_evidence', 'public.ediel_data_access_grants',
    'public.ediel_assignment_permission_links', 'public.metering_permissions', 'public.metering_permission_sites',
    'gridex_service_administration.scope_versions', 'gridex_received_sources.permission_transitions',
    'gridex_received_sources.validation_assessments',
  ]) await db.exec(`create table ${name} ()`)
  for (const name of [
    'gridex_ediel_ack_replay.lock_current_graph_v2', 'public.canonical_tenant_operation_decision',
    'gridex_ediel_responses.company_may_respond_v1',
    'gridex_bilateral_customer_sources.classified_scoped_permission_wallclock_v1',
    'gridex_utilts_binding.require_response_execution_actor_v1', 'gridex_utilts_binding.require_execution_actor_v1',
  ]) await db.exec(functionDdl(name))

  await db.query('insert into auth.users(id) values ($1)', [responseActor])
  await db.query('insert into public.user_profiles(id) values ($1)', [responseActor])
  await db.query("insert into public.companies(id,name) values ($1,'Test company')", [company])
  await db.query('insert into public.company_memberships(company_id,user_id,accepted_at) values ($1,$2,now())', [company,responseActor])
  await db.exec("insert into public.permissions(key,name) values ('metering.write','Test permission')")
  await db.query(`insert into public.user_permissions(company_id,user_id,permission_id,permission_key)
    select $1,$2,id,key from public.permissions where key='metering.write'`, [company,responseActor])
}
