// Samling 680220–680571. De publika anropens verkan på egna och främmande rader
// provas i r4456-rpc-company-isolation. Här kontrolleras även den direkta åtkomsten.
import type { PGlite } from '@electric-sql/pglite'
import { expect } from 'vitest'
import { SESSION } from './companyIsolationProbe'
import { COMPANY, MEMBER, type SeedGraph } from './twoCompanySeedGraph'

// För gemensamma tabeller anger vi en kolumn för ett skrivförsök utan bolagsfilter.
const tables = [
  ['gridex_answer_alarms.recipients', 'company_id'],
  ['gridex_billing_source.annual_consumption_statements', 'company_id'],
  ['gridex_billing_source.consumption_estimates', 'company_id'],
  ['gridex_billing_source.estimate_correction_applications', 'company_id'],
  ['gridex_billing_source.estimate_corrections', 'company_id'],
  ['gridex_billing_source.estimate_settings', 'company_id'],
  ['gridex_billing_source.estimate_template_approvals', 'version'],
  ['gridex_billing_source.estimate_template_versions', 'version'],
  ['gridex_billing_source.mail_source_receipts', 'company_id'],
  ['gridex_billing_source.mail_value_receipts', 'company_id'],
  ['gridex_certificate_trust.certificate_route_moves', 'id'],
  ['gridex_certificate_trust.issuer_crl_checks', 'id'],
  ['gridex_certificate_trust.issuer_crl_failures', 'id'],
  ['gridex_certificate_trust.issuer_crl_snapshots', 'id'],
  ['gridex_certificate_trust.recipient_address_changes', 'id'],
  ['gridex_certificate_trust.registered_recipient_approvals', 'registration_id'],
  ['gridex_registry_import.send_approvals', 'id'],
  ['public.ediel_answer_choices', 'company_id'],
  ['public.ediel_test_run_data', 'company_id'],
] as const

// En ny eller borttagen direkt rätt ska synas även om inga provrader matchar.
// De två publika utlösarfunktionerna ska, liksom de privata, sakna direkt åtkomst.
const access = {
  authenticated: [
    'public.gridex_answer_alarm_recipient_view_v1',
    'public.gridex_cancel_mail_v1',
    'public.gridex_check_ediel_answer_v1',
    'public.gridex_choose_ediel_answer_v1',
    'public.gridex_customer_mail_thread_v1',
    'public.gridex_ediel_answer_view_v1',
    'public.gridex_ediel_answered_elsewhere_v1',
    'public.gridex_platform_mail_freeze_v1',
    'public.gridex_preview_mail_reply_v1',
    'public.gridex_queue_mail_reply_v1',
    'public.gridex_retry_stopped_mail_v1',
    'public.gridex_save_answer_alarm_recipient_v1',
    'public.gridex_set_platform_mail_freeze_v1',
    'public.gridex_stopped_mail_v1',
  ],
  service_role: [
    'public.ediel_certificate_route_move_v1',
    'public.ediel_certificate_route_reviews_v1',
    'public.ediel_grid_owner_send_approve_v1',
    'public.ediel_grid_owner_send_review_v1',
    'public.ediel_issuer_crl_status_v1',
    'public.ediel_recipient_address_change_v1',
    'public.ediel_recipient_address_changes_v1',
    'public.ediel_recipient_check_finish_v1',
    'public.ediel_recipient_check_next_v1',
    'public.ediel_recipient_check_overview_v1',
    'public.ediel_recipient_check_scope_v1',
    'public.gridex_answer_alarm_task_status_v1',
    'public.gridex_archive_draft_tenant_legal_override_v2',
    'public.gridex_commit_e66_readiness_batch_v1',
    'public.gridex_control_tower_counts_v1',
    'public.gridex_list_consumption_estimates_v1',
    'public.gridex_metering_mail_annual_v1',
    'public.gridex_metering_mail_auto_approve_v1',
    'public.gridex_metering_mail_billing_queue_v1',
    'public.gridex_metering_mail_set_billing_gates_v1',
    'public.gridex_open_final_estimate_corrections_v1',
    'public.gridex_read_billing_month_edges_v1',
    'public.gridex_read_correctable_estimates_v1',
    'public.gridex_read_estimate_basis_v1',
    'public.gridex_read_estimate_corrections_for_underlay_v1',
    'public.gridex_read_estimate_settings_v1',
    'public.gridex_record_company_signer_v1',
    'public.gridex_refuse_company_signer_v1',
    'public.gridex_request_annual_consumption_v1',
    'public.gridex_save_annual_consumption_v1',
    'public.gridex_save_consumption_estimate_v1',
    'public.gridex_save_estimate_correction_v1',
    'public.gridex_save_estimate_settings_v1',
    'public.gridex_set_metering_billing_gates_v1',
    'public.gridex_set_signer_authority_mode_v1',
  ],
  internal: [
    'gridex_answer_alarms.alarms_v1',
    'gridex_answer_alarms.chosen_v1',
    'gridex_answer_alarms.covered_v1',
    'gridex_answer_alarms.may_answer_v1',
    'gridex_answer_alarms.open_v1',
    'gridex_answer_alarms.owners_v1',
    'gridex_answer_alarms.settings_v1',
    'gridex_answer_alarms.targets_v1',
    'gridex_answer_alarms.unmatched_confirmation_v1',
    'gridex_billing_source.basis_key_v1',
    'gridex_billing_source.correctable_estimate_v1',
    'gridex_billing_source.estimate_correction_applied_v1',
    'gridex_billing_source.estimate_correction_target_v1',
    'gridex_billing_source.estimate_mail_review_v1',
    'gridex_billing_source.estimate_settings_v1',
    'gridex_billing_source.estimate_streak_v1',
    'gridex_billing_source.export_ended_supply_v1',
    'gridex_billing_source.mail_basis_v1',
    'gridex_billing_source.mail_corrected_on_next_invoice_v1',
    'gridex_billing_source.mail_proposal_deviation_v1',
    'gridex_billing_source.mail_rows_sha256_v1',
    'gridex_billing_source.open_estimate_task_v1',
    'gridex_billing_source.remember_bases_v1',
    'gridex_billing_source.require_estimate_point_v1',
    'gridex_billing_source.require_estimate_service_v1',
    'gridex_billing_source.require_underlay_actor_v1',
    'gridex_billing_source.store_mail_proposal_v1',
    'gridex_billing_source.underlay_credited_v1',
    'gridex_billing_source.underlay_estimate_basis_v1',
    'gridex_billing_source.verified_annual_source_v1',
    'gridex_certificate_trust.address_change_retired_v1',
    'gridex_certificate_trust.approve_registered_recipient_v1',
    'gridex_certificate_trust.certificate_period_v1',
    'gridex_certificate_trust.certificate_route_move_state_v1',
    'gridex_certificate_trust.current_issuers_v1',
    'gridex_certificate_trust.current_receipt_v1',
    'gridex_certificate_trust.existing_address_v1',
    'gridex_certificate_trust.existing_leaves_v1',
    'gridex_certificate_trust.existing_recipient_v1',
    'gridex_certificate_trust.issuer_checked_v1',
    'gridex_certificate_trust.issuer_fetch_failure_v1',
    'gridex_certificate_trust.issuer_list_v1',
    'gridex_certificate_trust.issuer_lists_ready_v1',
    'gridex_certificate_trust.issuer_snapshot_v1',
    'gridex_certificate_trust.issuer_sources_v1',
    'gridex_certificate_trust.recipient_address_change_state_v1',
    'gridex_certificate_trust.registered_binding_v1',
    'gridex_certificate_trust.registered_read_v1',
    'gridex_certificate_trust.registered_recipient_evidence_v1',
    'gridex_certificate_trust.registered_recipient_state_v1',
    'gridex_certificate_trust.require_existing_inventory_v1',
    'gridex_certificate_trust.root_pem_v1',
    'gridex_ediel_answers.audit_v1',
    'gridex_ediel_answers.elsewhere_v1',
    'gridex_ediel_answers.may_answer_v1',
    'gridex_ediel_answers.own_task_v1',
    'gridex_ediel_answers.tokens_v1',
    'gridex_ediel_readiness.moved_registry_route_v1',
    'gridex_ediel_readiness.nearest_snapshot_v1',
    'gridex_ediel_readiness.unmoved_grid_owner_routes_v1',
    'gridex_first_mail.lock_for_support_v1',
    'gridex_first_mail.log_support_v1',
    'gridex_first_mail.refusal_v1',
    'gridex_first_mail.require_support_v1',
    'gridex_mail_reply.draft_v1',
    'gridex_mail_reply.may_reply_v1',
    'gridex_mail_reply.message_id_v1',
    'gridex_production_settings.delivery_edges_v1',
    'gridex_received_sources.supply_basis_key_v1',
    'gridex_registry_import.send_review_v1',
    'gridex_underlay_generation.month_edges_v1',
    'gridex_underlay_generation.received_supply_bounds_v1',
    'gridex_utilts_binding.keep_series_check_v1',
  ],
  trigger: [
    'gridex_billing_source.claim_estimate_corrections_v1',
    'gridex_billing_source.reject_estimate_mutation_v1',
    'gridex_ediel_answers.check_effect_v1',
    'gridex_ediel_answers.check_queue_v1',
    'gridex_ediel_answers.keep_task_v1',
    'gridex_private.capture_ediel_test_run_data',
    'public.gridex_finish_company_signer_check_v1',
    'public.gridex_lock_signed_contract_notice_days',
  ],
}

export async function checkCollectionFunctions(db: PGlite) {
  const names = Object.values(access).flat()
  expect(new Set(names).size).toBe(130)
  const { rows } = await db.query<{ name: string; trigger: boolean; roles: string[] }>(`
    select n.nspname||'.'||p.proname as name, p.prorettype='trigger'::regtype as trigger,
      array(select r.rolname::text from pg_roles r
        where r.rolname in ('anon','authenticated','service_role')
        and has_schema_privilege(r.oid,n.oid,'usage') and has_function_privilege(r.oid,p.oid,'execute')
        order by r.rolname) as roles
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname||'.'||p.proname=any($1::text[])`, [names])
  expect(rows.map(row => row.name).sort()).toEqual(names.sort())
  for (const { name, trigger, roles } of rows) {
    expect(trigger, name).toBe(access.trigger.includes(name))
    const expected = access.authenticated.includes(name) ? ['authenticated'] : access.service_role.includes(name) ? ['service_role'] : []
    expect(roles, name).toEqual(expected)
  }
}

export async function checkCollectionTables(db: PGlite, graph: SeedGraph) {
  expect(tables).toHaveLength(19)
  for (const side of ['A', 'B'] as const) {
    const other = side === 'A' ? 'B' : 'A'
    for (const role of ['authenticated', 'anon', 'service_role'] as const) {
      const claims = role === 'authenticated'
        ? { role, sub: MEMBER[side], aud: role, aal: 'aal2', session_id: SESSION[side] }
        : { role }
      await db.exec('begin')
      try {
        await db.query("select set_config('request.jwt.claims',$1,true),set_config('row_security','on',true)", [JSON.stringify(claims)])
        await db.exec(`set local role ${role}`)
        for (const [table, column] of tables) {
          const scoped = column === 'company_id' || column === 'registration_id'
          const value = column === 'company_id' ? COMPANY[other] : graph.value(table, other, column)
          if (scoped) {
            expect(value, table).toBeTypeOf('string')
            expect(value, table).not.toEqual(graph.value(table, side, column))
          }
          const where = scoped ? `${column} = $1` : 'true'
          const queries = [
            `select * from ${table} where ${where}`,
            scoped ? `insert into ${table} (${column}) values ($1)` : `insert into ${table} default values`,
            `update ${table} set ${column} = ${column} where ${where}`,
            `delete from ${table} where ${where}`,
          ]
          for (const sql of queries) {
            await db.exec('savepoint direct_access')
            try {
              const result = db.query(sql, scoped ? [value] : [])
              const label = `${side} ${role} ${sql}`
              if (role === 'service_role' && table.startsWith('public.') && sql.startsWith('select')) {
                expect((await result).rows, label).toHaveLength(1)
              } else {
                await expect(result, label).rejects.toMatchObject({ code: '42501' })
              }
            } finally {
              await db.exec('rollback to direct_access; release direct_access')
            }
          }
        }
      } finally {
        await db.exec('rollback')
      }
    }
  }
}
