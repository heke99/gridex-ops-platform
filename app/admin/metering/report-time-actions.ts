'use server'
// r443: PROV.A29, R18
// PROV.A29 (R44.3 rad 232) och R18 (rad 251): manuell registrering av det faktiska
// rapportögonblicket med källa, för ett mätvärde eller en mottagen transaktion. Ett mottaget
// E66/UTILTS bär ingen rapporttid som källan godtar (DTM+597, DTM+137, UNB och mottagning är
// inga rapporthändelser), så tiden tillförs separat. Behörighet metering.write, bolaget prövas
// mot användaren och varje rad ger en revisionsrad.
import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { recordMeteringReportTime, recordReceivedTransactionReportTime } from '@/lib/admin/meteringReportTimes'

const text = (form: FormData, key: string, max: number, required = true) => {
  const value = form.get(key)
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (required && (!trimmed || trimmed.length > max)) throw new Error(`${key} saknas eller är för lång.`)
  if (trimmed.length > max) throw new Error(`${key} är för lång.`)
  return trimmed
}

export async function recordMeteringReportTimeAction(form: FormData): Promise<void> {
  const guard = await requireAdminActionAccess(['metering.write'])
  const companyId = await assertCompanyAccessForGuard(text(form, 'company_id', 64), guard)
  const valueId = text(form, 'metering_value_id', 64, false)
  const transactionReference = text(form, 'transaction_reference', 128, false)
  if (Boolean(valueId) === Boolean(transactionReference)) throw new Error('Välj ett mätvärde eller ange en mottagen transaktion.')
  const report = { companyId, reportedAt: text(form, 'reported_at', 40), source: text(form, 'source', 300),
    sourceReference: text(form, 'source_reference', 200), actorUserId: guard.userId }
  if (valueId) await recordMeteringReportTime({ ...report, meteringValueId: valueId })
  else await recordReceivedTransactionReportTime({ ...report, transactionReference })
  revalidatePath('/admin/metering')
}
