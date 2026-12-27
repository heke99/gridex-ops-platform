'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { STOPPED_RESPONSE, verifyManualResponse, visibleReceipt } from '@/lib/ediel/operations/manualResponses'
import { canWriteOperationTaskCompany } from '@/lib/operations/db'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

// A decision about the review only. Never release, cancel or otherwise modify the queued response.
export async function closeStoppedResponse(form: FormData) {
  const { userId, companyId } = await requirePlatformAdminActionAccess()
  const id = form.get('itemId'), messageId = form.get('messageId'), version = form.get('version'), note = form.get('note')
  const type = form.get('type') ?? STOPPED_RESPONSE
  if (typeof type !== 'string' || !companyId || companyId !== form.get('companyId') || typeof id !== 'string' || typeof messageId !== 'string'
    || !isUuid(id) || !isUuid(messageId) || typeof version !== 'string' || !Number.isFinite(Date.parse(version))
    || typeof note !== 'string' || !note.trim() || note.length > 1000
    || !await canWriteOperationTaskCompany(await createSupabaseServerClient(),companyId)
    || !await verifyManualResponse(companyId,id,messageId,version,type)) throw new Error('Kontrollera bolag, motivering och aktuellt sändningsläge.')
  await resolve({ p_company:companyId, p_item:id, p_message:messageId, p_version:version, p_actor:userId,
    p_note:note.trim(), p_cannot_reply:type==='ediel_prodat_311_unanswered' && form.get('cannotReply')==='yes' })
}

export async function closeWrongRecipientContrl(form:FormData) {
  const { userId } = await requirePlatformAdminActionAccess()
  const id = form.get('itemId'), version = form.get('version'), note = form.get('note')
  if (typeof id!=='string' || !isUuid(id) || typeof version!=='string' || !Number.isFinite(Date.parse(version))
    || typeof note!=='string' || !note.trim() || note.length>1000) throw new Error('Kontrollera ärendet och ange ett skäl.')
  await resolve({ p_company:null,p_item:id,p_message:null,p_version:version,p_actor:userId,p_note:note.trim(),p_cannot_reply:false })
}

async function resolve(input:Record<string,string | boolean | null>) {
  const {data,error} = await supabaseService.rpc('gridex_resolve_ediel_review_v1',input)
  if (error || data !== true) throw new Error('Kontrollera uppgiften och svarsfristen. Läs in sidan igen.')
  revalidatePath('/admin/ediel/unresolved')
}

export async function closeEdielFollowUp(form: FormData) {
  const { userId,companyId } = await requirePlatformAdminActionAccess()
  const item=form.get('itemId'), message=form.get('messageId'), version=form.get('version')
  const note=form.get('note'), type=form.get('type')
  if (!companyId || companyId!==form.get('companyId') || typeof item!=='string' || !isUuid(item)
    || typeof message!=='string' || !isUuid(message) || typeof version!=='string' || !Number.isFinite(Date.parse(version))
    || typeof type!=='string' || typeof note!=='string' || !note.trim() || note.length>1000
    || !await canWriteOperationTaskCompany(await createSupabaseServerClient(),companyId)
    || !await visibleReceipt(companyId,item,message,type)) throw new Error('Kontrollera bolag, meddelande och motivering.')
  const { data,error }=await supabaseService.rpc('gridex_finish_ediel_follow_up_v1',{
    p_company:companyId,p_item:item,p_message:message,p_type:type,p_version:version,p_note:note.trim(),p_actor:userId,
  })
  if (error || data!==true) throw new Error('Granskningen kunde inte avslutas. Läs in sidan igen.')
  revalidatePath('/admin/ediel/unresolved')
}
