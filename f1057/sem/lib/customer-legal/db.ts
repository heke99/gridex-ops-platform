// Bolagsbundna läsningar och skrivningar för steg 13 (tenantDb stämplar company_id).
import type { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

type Table = ReturnType<typeof supabaseService.from>
export type ScopedSelect = ReturnType<Table['select']>
export type ScopedUpdate = ReturnType<Table['update']>

export function scopedSelect(companyId: string, table: string, columns: string): ScopedSelect {
  return tenantDb(companyId).from(table).select(columns) as ScopedSelect
}

export function scopedUpdate(companyId: string, table: string, values: Record<string, unknown>): ScopedUpdate {
  return tenantDb(companyId).from(table).update(values) as ScopedUpdate
}
