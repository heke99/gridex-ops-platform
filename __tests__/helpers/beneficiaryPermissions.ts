// r4456: G03, G05, NY.42
import type { PGlite } from '@electric-sql/pglite'
import { canonicalSchema, functionDdl, tableDdl, tableIndexes } from './canonicalPgliteSchema'
import { applyForwardMigration } from './forwardMigration'

// Anropas när uppdrag finns. Tom historik för VH, men samma kontroller som för en riktig läsning.
export async function installBeneficiaryPermissions(db: PGlite) {
  await db.exec(`
    ALTER TABLE ediel_service_assignments ADD scope_basis_version bigint DEFAULT 1, ADD status text DEFAULT 'active';
    ALTER TABLE ediel_service_evidence ADD approved_assignment_version bigint DEFAULT 1,
      ADD status text DEFAULT 'verified', ADD permission_termination_reason text, ADD permission_termination_at timestamptz,
      ADD permission_network_contract_start date DEFAULT '2025-01-01';
    ALTER TABLE metering_permissions ADD data_erased_at timestamptz, ADD data_erase_at timestamptz;
    CREATE SCHEMA gridex_service_permission;
    ${tableDdl('gridex_service_permission.request_timing_receipts')}
    ${functionDdl('gridex_service_permission.move_hold_v1')}
  `)
}

export async function installSiteHistory(db: PGlite) {
  const view = canonicalSchema.match(/^CREATE VIEW gridex_received_sources\.permission_effect_transitions_v1 AS[^;]+;/m)
  if (!view) throw Error('permission_effect_transitions_v1')
  await db.exec(`
    CREATE SCHEMA gridex_received_sources;
    ${tableDdl('gridex_received_sources.permission_transitions')}
    ${tableDdl('gridex_received_sources.permission_effect_receipts')}
    ${view[0]}
    ${functionDdl('gridex_received_sources.z15c_keep_closed_reason_v1')}
    CREATE SCHEMA gridex_vh_history;
    ${['deliveries','objects','closures','restorations'].map(table => tableDdl('gridex_vh_history.' + table)).join('\n')}
    ${functionDdl('gridex_ediel_services.vh_history_usable_v1')}
    ${tableDdl('gridex_ediel_ack_replay.metering_permission_limits')}
    ${tableDdl('gridex_ediel_ack_replay.metering_permission_data_locks')}
    INSERT INTO gridex_ediel_ack_replay.metering_permission_limits
      (company_id,permission_id,permission_site_id,facility_id,lifetime_end_at,received_data_until,history_delivered)
      SELECT company_id,metering_permission_id,id,facility_id,now()+interval '1 day',now()+interval '2 days',false
      FROM metering_permission_sites;
    ${functionDdl('gridex_ediel_ack_replay.permission_site_locked_v1')}`)
}

export async function installBeneficiaryExports(db: PGlite) {
  const foreignKeys = canonicalSchema.match(/^ALTER TABLE ONLY gridex_ediel_exports\.\w+\n +ADD CONSTRAINT \w+ FOREIGN KEY [^;]+;/gm)
  const triggers = canonicalSchema.match(/^CREATE TRIGGER beneficiary_export_.*;/gm)
  const privileges = canonicalSchema.match(/^(REVOKE|GRANT) ALL ON FUNCTION public\.ediel_\w+_beneficiary_exports?_v1\(.*;/gm)
  if (privileges?.length !== 8 || foreignKeys?.length !== 5 || triggers?.length !== 3) throw Error('beneficiary export constraints')
  await db.exec(`
    CREATE SCHEMA gridex_ediel_exports;
    ${['gridex_ediel_exports.jobs','gridex_ediel_exports.results'].map(table => [
      tableDdl(table), ...tableIndexes(table),
      'ALTER TABLE ' + table + ' ENABLE ROW LEVEL SECURITY;',
      'ALTER TABLE ' + table + ' FORCE ROW LEVEL SECURITY;',
    ].join('\n')).join('\n')}
    ${foreignKeys.join('\n')}
    ${functionDdl('gridex_ediel_exports.immutable_result_v1')}
    ${functionDdl('gridex_ediel_exports.immutable_scope_v1')}
    ${triggers.join('\n')}
    ${['queue','claim','execute','read'].map(action => functionDdl('public.ediel_' + action + '_beneficiary_export' + (action === 'claim' ? 's' : '') + '_v1')).join('\n')}
    REVOKE ALL ON SCHEMA gridex_ediel_exports FROM PUBLIC, anon, authenticated, service_role;
    REVOKE ALL ON ALL TABLES IN SCHEMA gridex_ediel_exports FROM PUBLIC, anon, authenticated, service_role;
    ${privileges.join('\n')}`)
  await applyForwardMigration(db,'20261005101500_ediel_beneficiary_export_jobs')
}

// Sätt upp den faktiska uppdateringen av platsens lås när Z15 registreras.
export async function installSiteLockTrigger(db: PGlite) {
  const view = canonicalSchema.match(/^CREATE VIEW public\.metering_values_readable_v1 [^;]+;/m)
  const trigger = canonicalSchema.match(/^CREATE TRIGGER permission_access .* ON public\.metering_permission_sites .*;/m)
  if (!view || !trigger) throw Error('metering permissions')
  await db.exec(`
    ALTER TABLE ediel_messages ADD status text, ADD message_received_at timestamptz, ADD application_reference text;
    ALTER TABLE metering_permissions ADD outbound_z18_message_id uuid;
    ${functionDdl('gridex_received_sources.z15c_agreed_erase_at_v1')}
    ALTER TABLE ediel_service_assignments ADD updated_at timestamptz;
    ${tableDdl('public.ediel_grant_revocation_bases')}
    ${tableDdl('gridex_service_administration.commands')}
    ${tableDdl('gridex_ediel_ack_replay.metering_value_permission_links')}
    ${tableDdl('public.metering_values')}
    ${tableDdl('public.normalized_metering_values')}
    ${tableDdl('public.metering_point_monthly_consumption')}
    ${tableDdl('public.customer_consumption_cache_revisions')}
    ${functionDdl('gridex_ediel_ack_replay.metering_value_readable_v1')}
    ${view[0]}
    ${functionDdl('gridex_ediel_ack_replay.readable_point_month_v1')}
    ${functionDdl('gridex_ediel_ack_replay.refresh_locked_metering_months_v1')}
    ${functionDdl('gridex_ediel_ack_replay.refresh_permission_site_v1')}
    ${functionDdl('gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1')}
    ${trigger[0]}`)
}
