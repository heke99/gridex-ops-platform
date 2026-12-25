'use server'

// Registrering av BRP-bortfall i admin (rättningsplanen 2026-12-07, steg 3;
// G2-BRP-BORTFALL). Behörigheten prövas per bolag här och igen i databasen
// (ediel_register_brp_loss_v1). Fristen räknas av regelregistret.
import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { BRP_LOSS_REASONS, interruptBrpLoss, registerBrpLoss, type BrpLossObstacle } from '@/lib/ediel/brpLoss'
import { stockholmDateTimeInputToUtc } from '@/lib/time/stockholm'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PATH = '/admin/ediel/brp-bortfall'

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim()

function readObstacle(form: FormData): BrpLossObstacle | undefined {
  const reason = text(form, 'reason')
  const local = text(form, 'occurredAt')
  const evidenceReference = text(form, 'evidenceReference')
  const offset = text(form, 'occurredOffset')
  if (!reason && !local && !evidenceReference && !offset) return
  if (!Object.hasOwn(BRP_LOSS_REASONS, reason) || !evidenceReference || evidenceReference.length > 500) {
    return redirect(PATH + '?status=invalid-obstacle')
  }
  try {
    const occurredAt = stockholmDateTimeInputToUtc(local, offset || null)
    return { reason: reason as BrpLossObstacle['reason'], occurredAt, evidenceReference }
  } catch {
    return redirect(PATH + '?status=invalid-obstacle')
  }
}

function handleObstacleError(error: unknown): never {
  if (error instanceof Error) {
    if (error.message === 'brp_loss_obstacle_invalid') return redirect(PATH + '?status=invalid-obstacle')
    if (error.message === 'brp_loss_obstacle_conflict' || error.message === 'brp_loss_not_open') {
      return redirect(PATH + '?status=obstacle-conflict')
    }
  }
  throw error
}

export async function interruptBrpLossAction(form: FormData): Promise<void> {
  const companyId = text(form, 'companyId')
  const lossId = text(form, 'lossId')
  if (!UUID.test(companyId) || !UUID.test(lossId)) throw new Error('Ogiltigt bolag eller bortfall.')
  const access = await requireCompanyScopedActionAccess(companyId, ['communication.write'])
  const obstacle = readObstacle(form)
  if (!obstacle) return redirect(PATH + '?status=invalid-obstacle')
  await interruptBrpLoss({ companyId, actorUserId: access.userId, lossId, obstacle }).catch(handleObstacleError)
  revalidatePath(PATH)
  redirect(PATH + '?status=interrupted')
}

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
  const obstacle = readObstacle(form)
  const result = await registerBrpLoss({
    ...(obstacle ? { obstacle } : {}),
    companyId,
    actorUserId: access.userId,
    environment,
    meteringPointId,
    notifiedAt,
    sourceReference,
    sourceSha256: createHash('sha256').update(noticeText, 'utf8').digest('hex'),
  }).catch(handleObstacleError)
  revalidatePath(PATH)
  redirect(`${PATH}?status=${result.obstacleReason ? 'interrupted' : result.status}`)
}
