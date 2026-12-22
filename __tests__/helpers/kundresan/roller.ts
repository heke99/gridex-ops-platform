import { readFileSync } from 'node:fs'
import type { Journey } from './resa'

/** Rollernas behörigheter, avlästa i ops-dev 2026-12-22. Migreringarna skapar behörigheterna men inte rollernas innehåll. */
const ROLES: Record<string, string> = {
  company_admin: `audit.read billing_underlay.export billing_underlay.read billing.settings.manage cases.read cases.write communication.read communication.send contracts.read contracts.write customers.erasure.execute customers.move_out.register
    customers.read customers.restriction.execute customers.write documents.read documents.write ediel.energy_sharing.manage integrations.read integrations.write masterdata.read masterdata.write metering_points.read metering_points.write
    metering.read metering.write partner_exports.read partner_exports.write poa.read poa.write pricing.read pricing.write reports.read sites.read sites.write switching.read switching.write tenants.invite tenants.read users.read users.write`,
  operations_manager: `audit.read billing_underlay.export billing_underlay.read cases.read cases.write communication.read communication.send contracts.read contracts.write customers.erasure.execute customers.move_out.register customers.read
    customers.restriction.execute customers.write documents.read documents.write ediel.energy_sharing.manage masterdata.read masterdata.write metering_points.read metering_points.write metering.read metering.write partner_exports.read
    partner_exports.write poa.read poa.write reports.read sites.read sites.write switching.read switching.write`,
  pricing_manager: 'audit.read contracts.create contracts.create_version contracts.edit_draft contracts.read contracts.write customers.read pricing.read pricing.write reports.read',
}

export async function giveRolesTheirPermissions(j: Journey) {
  for (const [role, keys] of Object.entries(ROLES)) {
    const wanted = keys.split(/\s+/)
    await j.stack.query(`insert into public.role_permissions(role_id, permission_id) select r.id, p.id from public.roles r cross join public.permissions p where r.key = $1 and p.key = any(select jsonb_array_elements_text($2::jsonb))`, [role, JSON.stringify(wanted)])
  }
  // I kedjan körs migreringen innan riggen har rollerna; i ops-dev finns de redan.
  await j.stack.query(readFileSync('supabase/migrations/20261222985800_switch_roles_may_prepare_messages.sql', 'utf8'))
}
