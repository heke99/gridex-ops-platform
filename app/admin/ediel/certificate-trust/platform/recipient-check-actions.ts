'use server'

import { after } from 'next/server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'

/** Startar nästa omgång på servern direkt. Databasen prövar att personen är superadmin och att ingen annan omgång pågår. */
export async function runRecipientChecksNowAction() {
  const who = await requirePlatformAdminActionAccess()
  if (who.isAdmin !== true || who.isPlatformAdmin !== true) throw Error('recipient_check_super_admin_required')
  const path = '/admin/ediel/certificate-trust/platform'
  after(async () => {
    const { runRecipientChecks } = await import('@/lib/ediel/security/publishedRecipientRun')
    await runRecipientChecks(who.userId).catch(() => console.error('[ediel-recipient-checks] manual run failed'))
  })
  revalidatePath(path)
  redirect(path + '?kontroll=startad#certifikatkontroll')
}
