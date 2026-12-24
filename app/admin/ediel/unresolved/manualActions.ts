'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { STOPPED_RESPONSE, verifyStoppedResponse } from '@/lib/ediel/operations/manualResponses'
import { canWriteOperationTaskCompany } from '@/lib/operations/db'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { tenantUpdate } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'

// A decision about the review only. Never release, cancel or otherwise modify the queued response.
export async function closeStoppedResponse(form: FormData) {
  const { userId, companyId } = await requirePlatformAdminActionAccess()
  const id = form.get('itemId'), messageId = form.get('messageId'), version = form.get('version'), note = form.get('note')
  if (!companyId || companyId !== form.get('companyId') || typeof id !== 'string' || typeof messageId !== 'string'
    || !isUuid(id) || !isUuid(messageId) || typeof version !== 'string' || !Number.isFinite(Date.parse(version))
    || typeof note !== 'string' || !note.trim() || note.length > 1000
    || !await canWriteOperationTaskCompany(await createSupabaseServerClient(),companyId)
    || !await verifyStoppedResponse(companyId,id,messageId,version)) throw new Error('Kontrollera bolag, motivering och aktuellt sändningsläge.')
  const now = new Date().toISOString()
  const {data,error} = await tenantUpdate(companyId,'ediel_manual_review_items',{
    status:'resolved', reviewed_by:userId, reviewed_at:now, updated_at:now,
    resolution_notes:'Inget nytt utskick behövs. '+note.trim(),
  }).eq('id',id).eq('ediel_message_id',messageId).eq('issue_type',STOPPED_RESPONSE)
    .eq('updated_at',version).in('status',['open','in_review']).select('id').maybeSingle()
  if (error || data?.id !== id) throw new Error('Uppgiften har ändrats. Läs in den igen.')
  revalidatePath('/admin/ediel/unresolved')
}
