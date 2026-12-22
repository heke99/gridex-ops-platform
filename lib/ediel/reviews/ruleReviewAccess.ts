// Åtkomst för regelprövningarnas åtgärder. Bolaget är det valda operativa bolaget och
// kommer aldrig från formuläret; databasen kontrollerar behörigheten igen.
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'

export const RULE_REVIEW_PERMISSION = 'metering.write' as const

export async function requireRuleReviewActor(): Promise<{ companyId: string, actorUserId: string }> {
  const access = await requireAdminActionAccess({ allOf: [RULE_REVIEW_PERMISSION] })
  const companyId = await requireOperationalCompanyId(access.userId)
  if (access.companyId !== companyId) throw new Error('Välj rätt bolag för åtgärden.')
  return { companyId, actorUserId: access.userId }
}

export function formText(form: FormData, key: string): string | null {
  const value = form.get(key)
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** Databasens och prövningens felkoder. Annat visas aldrig ordagrant för användaren. */
export function ruleReviewErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? '')
  return /(?:ediel_rule_review|producer_mandate|producer_case|metering_error|sharing_start)_[a-z_]+/.exec(message)?.[0] ?? 'ediel_rule_review_failed'
}
