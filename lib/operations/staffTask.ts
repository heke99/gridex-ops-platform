import { tenantInsert, tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'

const OPEN = ['open', 'in_progress', 'blocked', 'action_required']

type StaffTaskKey = { companyId: string; taskType: string; eventKey: string }

/** En synlig uppgift för personalen. Samma händelse ger aldrig två öppna uppgifter. */
export async function openStaffTaskOnce(input: StaffTaskKey & {
  customerId: string
  siteId?: string | null
  meteringPointId?: string | null
  title: string
  description: string
  priority?: 'normal' | 'high' | 'urgent'
  metadata?: Record<string, unknown>
}): Promise<void> {
  const found = await tenantSelect(input.companyId, 'customer_operation_tasks', 'id').eq('task_type', input.taskType)
    .eq('metadata->>eventKey', input.eventKey).in('status', OPEN).limit(1)
  if (found.error) throw found.error
  if ((found.data ?? []).length) return
  const { error } = await tenantInsert(input.companyId, 'customer_operation_tasks', {
    customer_id: input.customerId, site_id: input.siteId ?? null, metering_point_id: input.meteringPointId ?? null,
    task_type: input.taskType, status: 'open', priority: input.priority ?? 'high', title: input.title, description: input.description,
    metadata: { ...input.metadata, eventKey: input.eventKey },
  })
  if (error) throw error
}

/** Stänger uppgiften när felet är löst av sig självt. */
export async function closeStaffTask(input: StaffTaskKey): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await tenantUpdate(input.companyId, 'customer_operation_tasks', { status: 'done', resolved_at: now, updated_at: now })
    .eq('task_type', input.taskType).eq('metadata->>eventKey', input.eventKey).in('status', OPEN)
  if (error) throw error
}
