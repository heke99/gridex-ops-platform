import type { PermissionRequirement } from '@/lib/admin/accessModel'

/**
 * H33: the permission each resolvable Control Tower queue type needs. The queue type is read from
 * the company's own queue row on the server, never taken from the form.
 * - metering_period_gap: marks a metering gap as resolved (metering work).
 * - partner_export: requeues an export that sends customer data to a partner.
 * - customer_case: closes a customer case, including support cases. Operations roles get this only
 *   when their profile holds cases.write (B14 is planned, not yet in the role profiles).
 * - external_contract_intake: returns an external contract to customer intake review, the same
 *   permission as the intake page (customers.intake).
 * Any other queue type (billing_export_item, unknown types) cannot be resolved here.
 */
export const CONTROL_TOWER_QUEUE_TYPE_ACCESS: Readonly<Record<string, PermissionRequirement>> = Object.freeze({
  metering_period_gap: { allOf: ['metering.write'] },
  partner_export: { allOf: ['partner_exports.write'] },
  customer_case: { allOf: ['cases.write'] },
  external_contract_intake: { allOf: ['customers.write'] },
})

export function controlTowerQueueTypeAccess(queueType: string | null | undefined): PermissionRequirement | null {
  if (!queueType || !Object.prototype.hasOwnProperty.call(CONTROL_TOWER_QUEUE_TYPE_ACCESS, queueType)) return null
  return CONTROL_TOWER_QUEUE_TYPE_ACCESS[queueType]
}

/** Holds a permission for at least one resolvable queue type; the per-type check follows. */
export const CONTROL_TOWER_ROW_ACCESS: PermissionRequirement = {
  anyOf: [...new Set(Object.values(CONTROL_TOWER_QUEUE_TYPE_ACCESS).flatMap((requirement) => requirement.allOf ?? []))],
}

export const BATCH2B_AUTOMATION_ACCESS = { anyOf: ['customers.write', 'metering.write', 'billing_underlay.export', 'cases.write'] }
export const BATCH2C_AUTOMATION_ACCESS = { anyOf: ['metering.write', 'billing_underlay.export', 'cases.write'] }
export const BILLING_BLOCKER_ACCESS = { anyOf: ['cases.write', 'billing_underlay.export'] }
