// Databasen för provet av bolagsgränsen: hela schemat, samling 14 och två likadana provbolag.
import { readdirSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'
import { applyForwardMigration, isCaptured } from './forwardMigration'
import { insertMigrationReferenceRows } from './migrationReferenceRows'
import { registrySeeds } from './registryRpcIsolation'
import { SESSION } from './companyIsolationProbe'
import { COLLEAGUE, COMPANY, MARK, MEMBER, PLATFORM_ADMIN, seedTwoCompanyGraph, type RowOverrides, type Side } from './twoCompanySeedGraph'

const EXTRA_PERMISSIONS = [
  'customers.protected_identity.manage', 'billing_adjustment.full_credit_decide', 'billing_underlay.write', 'cases.write',
  'communication.write', 'contracts.create', 'contracts.write', 'customers.erasure.execute',
  'customers.restriction.execute', 'customers.write', 'documents.write', 'ediel.ai_purpose.review',
  'ediel.bilateral_profile.review', 'ediel.energy_sharing.manage', 'ediel.network_registry.review', 'ediel.read',
  'ediel.regulated_supply.review', 'ediel.retention.blob_decision_evidence', 'ediel.retention.completed_review_reason', 'ediel.retention.customer_fields',
  'ediel.retention.invoice_copy_evidence', 'ediel.retention.mime_bytes', 'ediel.retention.original_bytes', 'ediel.retention.purge',
  'ediel.retention.read', 'ediel.retention.review', 'ediel.retention.source_bytes', 'ediel.retention.submit',
  'ediel.send', 'ediel.service_evidence.review', 'ediel.source.review', 'ediel_testing.write',
  'ediel_testing.attest', 'billing.settings.manage', 'metering.archive.read', 'operations.write', 'pricing.write',
]
export const POINT = { A: '735999000000000101', B: '735999000000000201' } as const
export const EDIEL = { A: '40001', B: '40002' } as const
const EDIEL_GRID = { A: '41001', B: '41002' } as const
const letter = (side: Side) => (side === 'A' ? '1' : '2')

/** Värden som behövs för att en rad ska kunna användas. Övriga kolumner fylls i av radbyggaren. */
export const ROWS: RowOverrides = {
  'public.companies': side => ({ name: `${MARK[side]} Prov AB`, status: 'active', is_active: true, ediel_id: EDIEL[side], org_number: `55999900${letter(side)}0`, test_ediel_id: EDIEL[side], default_environment: 'test', market_role: 'electricity_supplier', actor_role: 'electricity_supplier', operating_environment: 'test', lifecycle_status: 'active', suspended_at: null, archived_at: null, closed_at: null, is_paused: false, billing_provider_environment: 'production' }),
  'public.white_label_platforms': side => ({ name: `${MARK[side]} plattform`, status: 'active' }),
  'public.white_label_platform_memberships': side => ({ user_id: MEMBER[side], membership_role: 'viewer', status: 'active' }),
  'public.company_memberships': side => ({ user_id: MEMBER[side], membership_role: 'admin', role_key: 'company_admin', status: 'active', is_active: true, accepted_at: '2026-01-01T00:00:00Z' }),
  'public.customers': side => ({ status: 'active', customer_type: 'private', customer_number: `${MARK[side]}-1001`, name: `${MARK[side]} Kund`, first_name: MARK[side], last_name: 'Kund', personal_number: `19900101-000${letter(side)}`, email: `${MARK[side].toLowerCase()}@prov.example.invalid`, is_test_data: true }),
  'public.metering_points': side => ({ metering_point_id: POINT[side], meter_point_id: POINT[side], ediel_metering_point_id: POINT[side], status: 'active', start_date: '2026-01-01', price_area_code: 'SE3', grid_area_code: 'TST', grid_owner_ediel_id: EDIEL_GRID[side], product_direction: 'consumption', archived_at: null, is_test_data: true }),
  'public.grid_owners': side => ({ name: `${MARK[side]} Nät`, owner_code: `T${letter(side)}`, ediel_id: EDIEL_GRID[side], environment: 'test', is_active: true, lifecycle_status: 'active' }),
  'public.tenant_counterparty_relations': () => ({ relation_type: 'ediel_transport_agent', environment: 'test', is_enabled: true, valid_from: '2026-01-01T00:00:00Z' }),
  'public.energy_sharing_cases': side => ({ metering_point_id: POINT[side], status: 'anmald', confirmed_at: null, closed_at: null, retain_until: null, sharing_start_date: null, sharing_end_date: null, reviewed_version_at_close: null, handler_note: MARK[side] }),
  'public.energy_sharing_case_points': side => ({ metering_point_id: POINT[side], point_type: 'uttag', share: 0.5, external_supplier: false, valid_from: '2026-01-01', valid_to: null, handler_note: MARK[side] }),
  'public.customer_protected_identities': () => ({ protection_class: 'population_registration', grid_owner_id: null, metering_point_id: null, grid_owner_customer_id: null, revoked_at: null }),
  'public.ediel_rule_reviews': side => ({ rule_id: 'KQ7', subject_type: 'prov_rad', subject_key: `${MARK[side]}-rad`, status: 'action_required', environment: 'test', rule_edition: 'PROV-1', review_hash: 'a'.repeat(64), input_refs: {}, outcome: {}, documentation: {}, locked_facts: {}, resolved_at: null, resolved_by: null, resolution: null, resolution_reference: null }),
  'public.ediel_energy_sharing_s_activations': () => ({ environment: 'test', dgi_ediel_id: '40001', role: 'DGI', purpose: 'energy_sharing', tested_families: ['PRODAT', 'APERAK'], tested_messages: ['Z13', 'Z14', 'Z15', 'Z18'], edition: 'P27', tested_association_code: 'PROV27', effective_from: '2027-04-01', revoked_at: null, revoked_by: null }),
  'gridex_contract_source_intake.artifacts': () => ({ kind: 'contract_requested_method' }),
  'gridex_transport_reviews.observations': side => ({ environment: 'test', rule: 'TR.05', reference: `${MARK[side]}-underlag`, warning: `${MARK[side]}-varning`, facts: { prov: true }, prior: null }),
}

export async function createIsolationDatabase(db: PGlite) {
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  const graph = await seedTwoCompanyGraph(db, { ...ROWS, ...registrySeeds })
  const permissions = [...new Set([...getRoleProfilePermissions('super_admin'), ...getRoleProfilePermissions('company_admin'), ...getRoleProfilePermissions('operations_manager'), ...EXTRA_PERMISSIONS])]
  await db.exec('set session_replication_role = replica')
  await db.exec('delete from public.user_permissions; delete from public.user_permission_overrides; delete from public.admin_users; delete from public.user_roles; delete from public.user_profiles')
  const people = [[MEMBER.A, COMPANY.A], [COLLEAGUE.A, COMPANY.A], [MEMBER.B, COMPANY.B], [COLLEAGUE.B, COMPANY.B], [PLATFORM_ADMIN, null]] as const
  await db.query(`insert into public.permissions(key,name,is_active) select k,k,true from unnest($1::text[]) k on conflict do nothing`, [permissions])
  for (const [user, company] of people) {
    await db.query(`insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())`, [user, `${user}@prov.example.invalid`])
    await db.query(`insert into public.user_profiles(id,user_status,email) values ($1,'active',$2)`, [user, `${user}@prov.example.invalid`])
    if (company === null) {
      await db.query(`insert into public.admin_users(user_id,role,is_active) values ($1,'super_admin',true)`, [user])
      continue
    }
    await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,role_key,status,is_active,accepted_at)
      values ($1,$2,'admin','company_admin','active',true,now()) on conflict do nothing`, [company, user])
    await db.query(`insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select $1,$2,p.id,p.key,'allow','active',true from public.permissions p where p.key=any($3::text[])`, [user, company, permissions])
  }
  for (const side of ['A', 'B'] as const) await db.query(`insert into auth.sessions(id,user_id) values ($1,$2)`, [SESSION[side], MEMBER[side]])
  // Inget i provdatan är gallrat: en gravsten skulle stoppa anropet före bolagskontrollen.
  const tombstones = (await db.query<{ name: string }>(`select 'gridex_ediel_retention.'||relname as name from pg_class where relkind='r' and relnamespace='gridex_ediel_retention'::regnamespace and relname like '%tombstones'`)).rows
  for (const { name } of tombstones) await db.exec(`delete from ${name}`)
  // Samma läsrätt till auth som i Supabase.
  await db.exec('set session_replication_role = origin; grant usage on schema auth to authenticated, service_role')
  return graph
}

/** Samling 14 var inte schemafångad när provet skrevs. När den fångats läggs bara dess rader. Senare migreringar kommer med själva. */
const COLLECTION_14 = [
  '20270120632001_sender_profile_approval', '20270120633001_imported_contract_pdf_archive', '20270120634001_customer_number_series',
  '20270120635001_catalog_intake_price_receipt', '20270120636001_bill_consumption_before_scheduled_end', '20270120637001_ack_shared_grid_owner',
  '20270120638001_utilts_received_sender_history', '20270120639001_imported_contract_price_hash', '20270120640001_shared_grid_owner_scope',
]
export async function applyPendingMigrations(db: PGlite) {
  const later = readdirSync('supabase/migrations').filter(file => /^\d{14}_.*\.sql$/.test(file) && !isCaptured(file)).map(file => file.slice(0, -4))
  for (const name of [...new Set([...COLLECTION_14, ...later])].sort()) await applyForwardMigration(db, name)
}
