'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isMonthlyCompanyId, saveMonthlyDraftSettings } from '@/lib/billing/monthlyDraftSettings'

export async function setMonthlyDraftsAction(companyId: string, version: string, enabled: boolean) {
  const actor = await requirePlatformAdminActionAccess()
  if (!isMonthlyCompanyId(companyId)) throw new Error('Ogiltigt bolag.')
  const path = `/admin/companies/${companyId}`
  const saved = await saveMonthlyDraftSettings(companyId, actor.userId, version, enabled).catch(() => false)
  if (!saved) {
    redirect(`${path}?error=${encodeURIComponent('Ändringen kunde inte bekräftas. Kontrollera bolagets inställningar och din behörighet.')}`)
  }
  revalidatePath(path)
  const message = enabled ? 'Månadsfakturering är på. Bara utkast skapas.' : 'Månadsfakturering är av.'
  redirect(`${path}?success=${encodeURIComponent(message)}`)
}
