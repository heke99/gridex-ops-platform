import type { PermissionRequirement } from '@/lib/admin/accessModel'

/**
 * Merging duplicate customers moves contracts, facilities, powers of attorney, operation tasks and
 * billing to the primary customer, and cannot be undone from the UI. Owner decision (H33): it is for
 * company administrators, operations and the customer service manager, not for sales.
 * customers.write together with masterdata.read gives exactly company_admin, admin,
 * operations_manager, operations_agent and customer_service_manager in ROLE_PERMISSION_PROFILES;
 * sales_manager lacks masterdata.read; customer_service_agent registers new customers with
 * customers.register and lacks customers.write.
 */
export const CUSTOMER_MERGE_ACCESS: PermissionRequirement = { allOf: ['customers.write', 'masterdata.read'] }
