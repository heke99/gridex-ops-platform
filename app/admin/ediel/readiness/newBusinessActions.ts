'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { retryProductionApprovalAfterSave } from '@/lib/ediel/productionApprovalRetry'
import { approvePortalStatus, markTestCompany, registerPortalStatus, savePortalSystem, setNewBusinessGate, unmarkTestCompany } from '@/lib/tenant/edielPortalStatus'
import { stockholmLocalToUtc } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

const text = (form: FormData, key: string) => { const value = form.get(key); return typeof value === 'string' && value.trim() ? value.trim() : null }

/** Fältet anger svensk tid. Ett ogiltigt eller tvetydigt klockslag ger null, och då nekar databasen. */
function swedishTime(value: string | null): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value ?? '')
  if (!match) return null
  const [year, month, day, hour, minute, second] = match.slice(1).map((part) => Number(part ?? 0))
  try { return stockholmLocalToUtc({ year, month, day, hour, minute, second }).toISOString() } catch { return null }
}
function finish(outcome: string): never {
  revalidatePath('/admin/ediel/readiness')
  redirect(`/admin/ediel/readiness?nyaAffarer=${outcome}#nya-affarer`)
}

export async function registerPortalStatusAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  const [companyId, actorRole] = (text(form, 'company') ?? '').split('|')
  if (!isUuid(companyId)) finish('ediel_portal_status_input_invalid')
  finish(await registerPortalStatus({
    companyId, actorUserId: operator.userId, actorRole, messageFamily: text(form, 'messageFamily') ?? '', portalStatus: text(form, 'portalStatus') ?? '',
    portalStatusAt: swedishTime(text(form, 'portalStatusAt')), evidenceReference: text(form, 'evidenceReference'),
    identity: {
      legalEdielId: text(form, 'legalEdielId'), unbEdielId: text(form, 'unbEdielId'), transportAgentEdielId: text(form, 'transportAgentEdielId'),
      edielAddress: text(form, 'edielAddress'), systemName: text(form, 'systemName'), systemVersion: text(form, 'systemVersion'),
    },
  }))
}

export async function approvePortalStatusAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  const companyId = text(form, 'companyId'), evidenceRegisteredAt = text(form, 'evidenceRegisteredAt')
  if (!isUuid(companyId) || !evidenceRegisteredAt) finish('ediel_portal_status_nothing_to_approve')
  finish(await approvePortalStatus({
    companyId: companyId as string, actorUserId: operator.userId, actorRole: text(form, 'actorRole') ?? '', messageFamily: text(form, 'messageFamily') ?? '',
    evidenceRegisteredAt: evidenceRegisteredAt as string,
  }))
}

export async function savePortalSystemAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  retryProductionApprovalAfterSave(null)
  finish(await savePortalSystem({
    actorUserId: operator.userId, messageFamily: text(form, 'messageFamily') ?? '', systemName: text(form, 'systemName') ?? '', systemVersion: text(form, 'systemVersion') ?? '',
  }))
}

export async function setNewBusinessGateAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  finish(await setNewBusinessGate({
    actorUserId: operator.userId, enabled: text(form, 'enabled') === 'true', reason: text(form, 'reason') ?? '',
    acknowledgedCompanyIds: form.getAll('acknowledgedCompanyIds').filter((value): value is string => isUuid(value)),
  }))
}

/** Databasen kräver superadmin. */
export async function markTestCompanyAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  const companyId = text(form, 'companyId')
  if (!isUuid(companyId)) finish('ediel_test_company_missing')
  finish(await markTestCompany({ actorUserId: operator.userId, companyId: companyId as string, reason: text(form, 'reason') ?? '' }))
}

export async function unmarkTestCompanyAction(form: FormData): Promise<void> {
  const operator = await requirePlatformAdminActionAccess()
  const companyId = text(form, 'companyId'), markId = text(form, 'markId')
  if (!isUuid(companyId) || !isUuid(markId)) finish('ediel_test_company_mark_missing')
  finish(await unmarkTestCompany({ actorUserId: operator.userId, companyId: companyId as string, markId: markId as string }))
}
