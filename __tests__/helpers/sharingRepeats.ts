// r4456: NY.45, SV.10
import type { PGlite } from '@electric-sql/pglite'
import { functionDdl, readMigration, tableDdl } from './canonicalPgliteSchema'

// Extend the S fixture with the V ledger. This port isolates the existing
// date, evidence and activation assessment from the new repeat gate.
export async function setupSharingRepeats(db: PGlite) {
  const prior = readMigration('20261230600000_energy_sharing_v_requests.sql')
  await db.exec(`
    CREATE SCHEMA gridex_service_permission;
    ${tableDdl('public.ediel_service_assignments')}
    ${tableDdl('public.metering_permission_sites')}
    ${tableDdl('public.platform_actor_identifiers')}
    ${tableDdl('gridex_service_permission.origins')}
    ${tableDdl('gridex_service_permission.request_timing_receipts')}
    ${prior.match(/CREATE TABLE public\.energy_sharing_service_links \([\s\S]*?\n\);/)![0]}
    CREATE FUNCTION public.gridex_energy_sharing_request_state_v1(p_company_id uuid, p_assignment_id uuid)
      RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT '{"status":"authorized","missing":[]}'::jsonb$$;
    ${functionDdl('public.gridex_energy_sharing_requested_v1', prior)}
    ${functionDdl('public.gridex_energy_sharing_request_gate_v1', prior)}
    REVOKE ALL ON FUNCTION public.gridex_energy_sharing_request_gate_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
  `)
  await db.exec(readMigration('20270120430000_sharing_repeats.sql'))
}
