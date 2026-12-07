'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import {
  parseSmimeReattributionApply,
  SMIME_REATTRIBUTION_BATCH,
  SMIME_REATTRIBUTION_RPC,
  smimeReattributionErrorText,
  type SmimeReattributionActionState,
} from '@/lib/inbound-mail/smimePayloadReattribution'

// S1-G: applies one batch of the reviewed dry run. The RPC re-checks the
// platform admin and session from auth.uid() and audits every changed row.
// The result is returned to the form, never read back from the URL.
// Used with useActionState; the previous state and the form carry no input.
export async function applySmimePayloadReattributionAction(): Promise<SmimeReattributionActionState> {
  await requirePlatformAdminActionAccess()
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.rpc(SMIME_REATTRIBUTION_RPC, { p_apply: true, p_limit: SMIME_REATTRIBUTION_BATCH })
  if (error) return { status: 'error', message: smimeReattributionErrorText(error.message) }
  let result: ReturnType<typeof parseSmimeReattributionApply>
  try { result = parseSmimeReattributionApply(data) } catch (parseError) {
    return { status: 'error', message: smimeReattributionErrorText(parseError instanceof Error ? parseError.message : null) }
  }
  revalidatePath('/admin/inbound-mail')
  return { status: 'applied', changed: result.changed, remaining: result.remaining }
}
