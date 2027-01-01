import { createSupabaseServerClient } from '@/lib/supabase/server'

import { cookies } from 'next/headers'
import { ADMIN_NAVIGATION_MODE_COOKIE, normalizeAdminNavigationMode } from '@/lib/admin/navigationPreferences'

export async function inCompanyView() {
  const mode = (await cookies()).get(ADMIN_NAVIGATION_MODE_COOKIE)?.value
  return normalizeAdminNavigationMode(mode) === 'company_view'
}

type MailState = { reason?: string | null; globallyFrozen: boolean; updatedAt: string; frozenChannels: string[] }

export async function platformMailState(change?: { frozen: boolean; reason: string; updatedAt: string }): Promise<MailState> {
  const db = await createSupabaseServerClient() as unknown as {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: MailState | null; error: { message: string } | null }>
  }
  const { data, error } = change
    ? await db.rpc('gridex_set_platform_mail_freeze_v1', {
      p_frozen: change.frozen, p_confirmed: true, p_reason: change.reason, p_expected_updated_at: change.updatedAt,
    })
    : await db.rpc('gridex_platform_mail_freeze_v1', {})
  if (error || !data || typeof data.globallyFrozen !== 'boolean' || !Array.isArray(data.frozenChannels)
    || typeof data.updatedAt !== 'string' || !Number.isFinite(Date.parse(data.updatedAt))
    || (change && change.frozen !== data.globallyFrozen)) {
    throw new Error(error?.message ?? 'mail_freeze_unconfirmed')
  }
  return data
}
