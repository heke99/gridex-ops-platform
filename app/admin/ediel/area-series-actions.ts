'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

// R44.5.6. A person approves one S05 series outside the product list. The database checks
// the permission, the company and the original again and writes the audit log.
import { revalidatePath } from 'next/cache'
import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { getEdielMessageById } from '@/lib/ediel/db'
import { approveAreaSeries } from '@/lib/ediel/utilts/areaSeries'
import { isUuid } from '@/lib/validation/uuid'

export type AreaSeriesApproval = { approved: boolean; message: string }
const text = (form: FormData, key: string) => { const value = form.get(key); return typeof value === 'string' ? value.trim() : '' }

export async function approveAreaSeriesAction(form: FormData): Promise<AreaSeriesApproval> {
  const companyId = text(form, 'companyId'), sourceId = text(form, 'sourceMessageId'), transactionId = text(form, 'transactionId'), reason = text(form, 'reason')
  if (!isUuid(companyId) || !isUuid(sourceId) || !transactionId || !reason || reason.length > 500) return { approved: false, message: 'Ange en motivering, högst 500 tecken.' }
  try {
    const access = await requireCompanyOperationalActionAccess(companyId, { allOf: ['metering.write'] })
    const message = await getEdielMessageById(sourceId, { companyId })
    if (!message || message.company_id !== companyId) return { approved: false, message: 'Meddelandet finns inte i bolaget.' }
    await approveAreaSeries({ companyId, environment: message.environment, sourceId }, { actorUserId: access.userId, transactionId, reason })
  } catch {
    return { approved: false, message: adminProblem('GX-EDIEL-D75', 'Serien kunde inte godkännas. Kontrollera din behörighet, läs om sidan och försök igen.', 'access') }
  }
  revalidatePath(`/admin/ediel/messages/${sourceId}`)
  return { approved: true, message: 'Serien är godkänd. Kör meddelandet igen för att spara den och svara avsändaren.' }
}
