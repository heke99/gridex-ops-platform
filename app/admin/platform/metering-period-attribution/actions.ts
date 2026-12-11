'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { parsePeriodAttributionMode, setPeriodAttributionMode } from '@/lib/metering/periodAttributionAdmin'
import { requireUuid } from '@/lib/validation/uuid'

// Steg 9, ägarbeslut 2026-12-10: bara plattformsadmin byter läge. Databasen
// prövar behörigheten igen och skriver revisionsloggen.
export async function setPeriodAttributionModeAction(formData: FormData): Promise<void> {
  await requirePlatformAdminActionAccess()
  const companyId = requireUuid(formData.get('company_id'), 'company_id')
  const mode = parsePeriodAttributionMode(formData.get('mode'))
  if (!mode) throw new Error('Ogiltigt läge.')
  const supabase = await createSupabaseServerClient()
  await setPeriodAttributionMode(supabase, { companyId, mode, note: String(formData.get('note') ?? '') })
  revalidatePath('/admin/platform/metering-period-attribution')
}
