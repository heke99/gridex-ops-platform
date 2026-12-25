// r4456: 24.11
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { id, quietly } from './helpers/supplyReceptionStack'

// Every new reader requires an explicit classification. A platform operation
// has no tenant selector and must never be treated as a tenant write path.
const platform = [
  'public.gridex_audit_critical_row_change',
  'public.gridex_ops_health_checks',
  'public.gridex_approve_grid_owner_termination_notice_channel_v1',
  'public.gridex_backfill_grid_owner_verification',
  'public.gridex_confirm_grid_owner_empty_subaddress',
  'public.gridex_guard_grid_owner_contact_channel_v1',
  'public.gridex_platform_dashboard_summary_v1',
  'public.gridex_reconcile_grid_owner_mappings_v1',
]
const scoped = [
  'gridex_received_sources.owner_rows_match',
  'gridex_ediel_ack_replay.create_scope_v2',
  'gridex_ediel_ack_replay.create_v1',
  'gridex_bilateral_prodat.scope_v1',
  'gridex_e66_intake.separate_peak_review_v1',
  'gridex_prodat_object_batch.require_wire_projection_v1',
  'gridex_received_sources.document_reference_facts_v1',
  'gridex_regulated_supply.receive_production_v1',
  'gridex_regulated_supply.scope_v1',
  'gridex_utilts_binding.area_owner_ids_v1',
  'gridex_utilts_binding.dgi_e73_binding_v1',
  'gridex_utilts_binding.lock_attribution_v1',
  'public.customer_protected_identities_company_check_v1',
  'public.gridex_approve_bilateral_prodat_agreement_v1',
  'public.gridex_assert_verified_site_owner_for_manual_outbox',
  'public.gridex_bind_protected_identity_v1',
  'public.gridex_complete_termination_grid_notice_v2',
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
  and p.prosrc ~* '\\mcompany_id\\M'
  order by 1
`)
  ).rows
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120637001_ack_shared_grid_owner')
  await applyForwardMigration(db, '20270120640001_shared_grid_owner_scope')
}, 300000)
afterAll(async () => {
  await db?.close()
})
it('lists every company-scoped grid owner reader and requires an explicit shared branch', async () => {
  const rows = await catalog()
  expect(rows.map((r) => r.name).filter((n) => !platform.includes(n))).toEqual([...scoped].sort())
  for (const { name, body } of rows)
    if (scoped.includes(name)) {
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
