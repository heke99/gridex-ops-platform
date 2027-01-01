'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { getEdielMessageById } from '@/lib/ediel/db'
import { getScopedEdielProductionReadiness } from '@/lib/ediel/scopedCapabilityReadiness'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

export async function registerAiListTrialAction(companyId: string, form: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  if (!admin.isPlatformAdmin || !admin.roles.some(isPlatformSuperAdminRole) || !isUuid(companyId)) {
    throw Error('Du saknar rätt att registrera provet.')
  }
  const path = '/admin/platform/go-live/' + companyId
  let saved = false
  try {
    const value = (name: string) => String(form.get(name) ?? '').trim()
    const messageId = value('list')
    const reference = value('reference')
    const tested = value('tested')
    const valid = value('valid')
    const day = /^\d{4}-\d{2}-\d{2}$/
    if (!isUuid(messageId) || !day.test(tested) || !day.test(valid) || !reference || reference.length > 200) throw Error()
    const list = await getEdielMessageById(messageId, { companyId })
    if (!list || list.company_id !== companyId || list.id !== messageId || list.environment !== 'production'
      || list.direction !== 'outbound' || list.message_family !== 'AI_LIST' || list.message_code !== 'AI') throw Error()
    const snapshot = await getScopedEdielProductionReadiness(list)
    const rpc = supabaseService.rpc.bind(supabaseService) as unknown as
      (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
    const { data, error } = await rpc('ediel_register_ai_list_trial_v1', {
      p_company_id: companyId, p_actor_user_id: admin.userId, p_message_id: list.id, p_legal_actor_id: snapshot.scope.actorId,
      p_release_sha: snapshot.dependencies.deploymentCapabilityFingerprint, p_rulepack_hash: snapshot.dependencies.rulepackHash,
      p_expected_dependency_hash: snapshot.dependencyHash, p_tested_on: tested, p_reference: reference, p_valid_through: valid,
    })
    saved = !error && typeof data === 'string' && isUuid(data)
  } catch {
    // Alla fel stannar här. Inget underlag eller tekniskt fel lämnas till webbläsaren.
  }
  revalidatePath(path)
  const message = saved ? 'Provet för anläggningslistan är registrerat. Inget har skickats.'
    : 'Provet kunde inte bekräftas. Kontrollera bolag, lista, datum, referens och godkända prov.'
  redirect(path + '?status=' + (saved ? 'prepared' : 'blocked') + '&message=' + encodeURIComponent(message))
}
