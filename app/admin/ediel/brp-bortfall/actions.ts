'use server'

// Registrering av BRP-bortfall i admin (rättningsplanen 2026-12-07, steg 3;
// G2-BRP-BORTFALL). Behörigheten prövas per bolag här och igen i databasen
// (ediel_register_brp_loss_v1). Fristen räknas av regelregistret.
import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { registerBrpLoss } from '@/lib/ediel/brpLoss'
import { stockholmDateTimeInputToUtc } from '@/lib/time/stockholm'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PATH = '/admin/ediel/brp-bortfall'

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim()

export async function registerBrpLossAction(form: FormData): Promise<void> {
  const companyId = text(form, 'companyId')
  if (!UUID.test(companyId)) throw new Error('Ogiltigt bolag.')
  const access = await requireCompanyScopedActionAccess(companyId, ['communication.write'])

  const meteringPointId = text(form, 'meteringPointId')
  const environment = text(form, 'environment')
  const local = text(form, 'notifiedAt')
  const sourceReference = text(form, 'sourceReference')
  const noticeText = text(form, 'noticeText')
  if (!UUID.test(meteringPointId)) throw new Error('Ogiltig anläggning.')
  if (environment !== 'test' && environment !== 'production') throw new Error('Ogiltig Ediel-miljö.')
  if (!sourceReference || sourceReference.length > 500) throw new Error('Ange underrättelsens referens (högst 500 tecken).')
  if (!noticeText) throw new Error('Klistra in underrättelsens text.')

  let notifiedAt: string
  try {
    notifiedAt = stockholmDateTimeInputToUtc(local, text(form, 'notifiedOffset') || null)
  } catch {
    return redirect(PATH + '?status=invalid-time')
  }
  const result = await registerBrpLoss({
    companyId,
    actorUserId: access.userId,
    environment,
    meteringPointId,
    notifiedAt,
    sourceReference,
    sourceSha256: createHash('sha256').update(noticeText, 'utf8').digest('hex'),
  })
  revalidatePath(PATH)
  redirect(`${PATH}?status=${result.status}`)
}
