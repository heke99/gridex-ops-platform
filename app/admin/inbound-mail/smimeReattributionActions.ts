'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import {
  parseSmimeReattributionApply,
  SMIME_REATTRIBUTION_BATCH,
  SMIME_REATTRIBUTION_RPC,
} from '@/lib/inbound-mail/smimePayloadReattribution'

// S1-G: applies one batch of the reviewed dry run. The RPC re-checks the
// platform admin and session from auth.uid() and audits every changed row.
export async function applySmimePayloadReattributionAction() {
  await requirePlatformAdminActionAccess()
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.rpc(SMIME_REATTRIBUTION_RPC, { p_apply: true, p_limit: SMIME_REATTRIBUTION_BATCH })
  if (error) throw new Error(error.message)
  const result = parseSmimeReattributionApply(data)
  revalidatePath('/admin/inbound-mail')
  redirect(`/admin/inbound-mail?smime_reattribution=review&smime_changed=${result.changed}&smime_remaining=${result.remaining}#smime-reattribution`)
}
