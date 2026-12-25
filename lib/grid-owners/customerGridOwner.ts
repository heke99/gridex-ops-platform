import type { GridOwnerRow } from '@/lib/masterdata/types'

type CustomerGridOwner = Pick<GridOwnerRow, 'is_active' | 'lifecycle_status' | 'excluded_from_electricity_scope' |
  'is_electricity_grid_owner_scope' | 'can_start_supplier_switch' | 'ediel_id'>

/** The shared register must meet the same conditions when the form is submitted as when it is displayed. */
export function isCustomerGridOwner(row: CustomerGridOwner) {
  return row.is_active === true && row.lifecycle_status !== 'blocked' &&
    row.excluded_from_electricity_scope !== true && row.is_electricity_grid_owner_scope === true &&
    row.can_start_supplier_switch === true && Boolean(row.ediel_id)
}
