// Daglig schemalagd lagringsregel för portalinloggningar och webb-/onboardingansökningar
// (ägarbeslut 2026-12-04/05). Samma mönster som kunddatagallringen (#1289): separat
// route, kill switch, dry-run och automationsaktör.
//
// Per bolag:
//  1. gridex_purge_portal_application_records_v1: gallrar (b) inloggningshistorik
//     (12 mån) och (c) övergivna utkast/oanvända länkar (2 mån, eller direkt när de
//     ersatts av en signatur). (a) konton och (d) signerade handlingar rörs aldrig.
//  2. Stängning av upphörd portalåtkomst: kunder i läge notice_due får ett
//     aviseringsmejl (mall portal.access_closure_notice, via sendCompanyEmail →
//     tenant_email_outbox) och aviseringen registreras i databasen. Stängningen sker
//     tidigast 14 dagar efter att mejlet bekräftats skickat (databasen kräver det).
// Ett fel i ett bolag stoppar inte övriga bolag. Varje RPC får exakt ett p_company_id
// och databasen kräver att aktören är aktiv medlem i just det bolaget.
//
// Styrning (miljövariabler):
//  - PORTAL_RETENTION_ENABLED=1 krävs för att jobbet ska köra alls (kill switch).
//  - PORTAL_RETENTION_DRY_RUN=1 eller ?dry_run=1 → endast omprövning: inga raderingar,
//    inga mejl, inga stängningar.
//  - PORTAL_RETENTION_ACTOR_USER_ID: automationsaktörens användar-id (krävs i skarpt läge).
//    Aktören måste vara aktiv medlem i varje bolag; saknas den avbryts varje bolag med
//    portal_retention_actor_not_configured innan något raderas, skickas eller stängs.
//
// PORTAL_RETENTION_ACTOR_USER_ID ska vara systemkontot 7e5e0000-0000-4000-8000-00000000d0a1
// (#1298). Endast det får det smala undantaget i gridex_ediel_retention.record_target_guard_v1:
// customer_portal_api_access_logs/customer_portal_events äldre än 12 mån och oanvända,
// återkallade/utgångna signeringslänkar äldre än 2 mån raderas, utom vid legal hold eller
// behandlingsbegränsning. Annan aktör får native_class_retention_required för de tabellerna.
export type Rpc = <T = unknown>(
  fn: string,
  args: Record<string, unknown>,
  /** Radfönster för funktioner som svarar med rader. PostgREST lämnar annars högst 1 000. */
  range?: { from: number; to: number; orderBy: string },
) => Promise<{ data: T | null; error: { message: string; code?: string } | null }>

export const PORTAL_ACCESS_GRACE_DAYS = 90
export const PORTAL_ACCESS_NOTICE_DAYS = 14

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export type PortalRetentionCronConfig =
  | { enabled: false }
  | { enabled: true; dryRun: boolean; actorUserId: string | null }

export function readPortalRetentionCronConfig(
  env: Record<string, string | undefined>,
  dryRunParam: string | null,
): PortalRetentionCronConfig {
  if (String(env.PORTAL_RETENTION_ENABLED ?? '').trim() !== '1') return { enabled: false }
  const param = String(dryRunParam ?? '').trim().toLowerCase()
  const dryRun = String(env.PORTAL_RETENTION_DRY_RUN ?? '').trim() === '1' || param === '1' || param === 'true'
  const actor = String(env.PORTAL_RETENTION_ACTOR_USER_ID ?? '').trim()
  return { enabled: true, dryRun, actorUserId: UUID.test(actor) ? actor : null }
}

export type ClosureStage = {
  customer_id: string
  stage: string
  grace_anchor_at?: string | null
  closes_at?: string | null
}

export type SendClosureNotice = (input: {
  companyId: string
  customerId: string
  accessClosureDate: string
  idempotencyKey: string
  /** Det misslyckade mejlet som det nya ersätter. Sparas i loggen så att ett avbrott kan återupptas. */
  replacesCommunicationLogId?: string
}) => Promise<{ ok: true; communicationLogId: string } | { ok: false; errorCode: string }>

export type CompanyPortalRetentionOutcome = {
  companyId: string
  ok: boolean
  purge?: { mode: string; summary: unknown }
  notices?: { due: number; recorded: number; failed: number; undelivered?: number; resent?: number }
  closure?: { mode: string; accountsClosed: number; identitiesDisabled: number; stages: Record<string, number> }
  errorCode?: string
}

function errorCodeOf(error: unknown, fallback: string): string {
  const message = error && typeof error === 'object' ? String((error as { message?: unknown }).message ?? '') : ''
  const match = /portal_retention_[a-z0-9_]+/.exec(message)
  return (match?.[0] ?? fallback).slice(0, 80)
}

type FailedNotice = { customer_id: string; communication_log_id: string; grace_anchor_at: string; retry_due: boolean; attempts: number; pending_communication_log_id?: string | null }

const STATUS_PAGE_SIZE = 1000

/** Alla kunder i bolaget. Ett svar kortare än en sida är slutet. */
async function readClosureStages(rpc: Rpc, companyId: string): Promise<ClosureStage[]> {
  const rows: ClosureStage[] = []
  for (;;) {
    const { data, error } = await rpc<ClosureStage[]>('gridex_portal_access_closure_status_v1', { p_company_id: companyId },
      { from: rows.length, to: rows.length + STATUS_PAGE_SIZE - 1, orderBy: 'customer_id' })
    if (error) throw new Error(error.message)
    if (!Array.isArray(data)) return rows
    rows.push(...data)
    if (data.length < STATUS_PAGE_SIZE) return rows
  }
}

// Datum som visas i aviseringen. Mejlet säger "tidigast": tiden räknas från bekräftat utskick,
// som kan komma efter att mejlet lagts i kön.
export function accessClosureDate(now: Date): string {
  return new Date(now.getTime() + PORTAL_ACCESS_NOTICE_DAYS * 86_400_000).toISOString().slice(0, 10)
}

export async function runPortalRetentionForCompanies(input: {
  companyIds: string[]
  actorUserId: string | null
  dryRun: boolean
  rpc: Rpc
  sendNotice: SendClosureNotice
  now?: () => Date
  log?: (event: string, fields: Record<string, unknown>) => void
}): Promise<CompanyPortalRetentionOutcome[]> {
  const log = input.log ?? (() => {})
  const now = input.now ?? (() => new Date())
  const outcomes: CompanyPortalRetentionOutcome[] = []
  for (const companyId of input.companyIds) {
    try {
      if (!input.dryRun && !input.actorUserId) throw new Error('portal_retention_actor_not_configured')
      const purge = await input.rpc<{ mode?: string; summary?: unknown }>('gridex_purge_portal_application_records_v1', {
        p_company_id: companyId,
        p_actor_user_id: input.actorUserId,
        p_dry_run: input.dryRun,
      })
      if (purge.error) throw new Error(purge.error.message)

      const rows = await readClosureStages(input.rpc, companyId)
      const stages: Record<string, number> = {}
      for (const row of rows) stages[row.stage] = (stages[row.stage] ?? 0) + 1
      const due = rows.filter(row => row.stage === 'notice_due')
      let recorded = 0
      let failed = 0
      if (!input.dryRun) {
        for (const row of due) {
          // Ett utskick per kund och karensgrund: sendCompanyEmail är idempotent på nyckeln
          // och databasen avvisar en andra avisering för samma grund.
          try {
            const sent = await input.sendNotice({
              companyId,
              customerId: row.customer_id,
              accessClosureDate: accessClosureDate(now()),
              idempotencyKey: `portal-access-closure-notice:${row.customer_id}:${row.grace_anchor_at ?? 'unknown'}`,
            })
            if (!sent.ok) {
              failed += 1
              log('notice_failed', { companyId, errorCode: sent.errorCode })
              continue
            }
            const noted = await input.rpc('gridex_record_portal_access_closure_notice_v1', {
              p_company_id: companyId,
              p_actor_user_id: input.actorUserId,
              p_customer_id: row.customer_id,
              p_communication_log_id: sent.communicationLogId,
            })
            if (noted.error) {
              failed += 1
              log('notice_record_failed', { companyId, errorCode: errorCodeOf(noted.error, 'portal_retention_notice_record_failed') })
            } else recorded += 1
          } catch {
            failed += 1
            // The delivery may already have succeeded. Leave the grace anchor
            // and idempotency key untouched, and never infer a delivery receipt.
            log('notice_failed', { companyId })
            try {
              const { createCustomerDataTask } = await import('@/lib/customers/dataTasks')
              await createCustomerDataTask({
                companyId, customerId: row.customer_id, actorUserId: input.actorUserId,
                taskType: 'contact_customer', priority: 'high', matchDescription: true, requirePersisted: true,
                description: `Kontrollera aviseringen om avslutad portalåtkomst. Kontrollera journalen innan ny kontakt. Karens från ${row.grace_anchor_at ?? 'okänt datum'}.`,
              })
            } catch {
              log('notice_record_failed', { companyId })
            }
          }
        }
      }

      // En avisering som aldrig kom fram stänger inte portalen. Handläggaren får en uppgift,
      // och ett nytt mejl skickas när adressen ändrats eller efter sju dagar (högst tre försök).
      let undelivered = 0
      let resent = 0
      if (rows.some(row => row.stage === 'notice_pending_delivery')) {
        const failedNotices = await input.rpc<FailedNotice[]>('gridex_failed_portal_access_closure_notices_v1', { p_company_id: companyId })
        if (failedNotices.error) throw new Error(failedNotices.error.message)
        const list = Array.isArray(failedNotices.data) ? failedNotices.data : []
        undelivered = list.length
        for (const notice of input.dryRun ? [] : list) {
          try {
            if (notice.pending_communication_log_id || notice.retry_due) {
              const sent = notice.pending_communication_log_id
                ? { ok: true as const, communicationLogId: notice.pending_communication_log_id }
                : await input.sendNotice({
                companyId, customerId: notice.customer_id, accessClosureDate: accessClosureDate(now()),
                idempotencyKey: `portal-access-closure-notice:${notice.customer_id}:${notice.grace_anchor_at}:after:${notice.communication_log_id}`,
                replacesCommunicationLogId: notice.communication_log_id,
              })
              if (sent.ok) {
                const replaced = await input.rpc('gridex_replace_failed_portal_access_closure_notice_v1', {
                  p_company_id: companyId, p_actor_user_id: input.actorUserId, p_customer_id: notice.customer_id,
                  p_failed_communication_log_id: notice.communication_log_id, p_communication_log_id: sent.communicationLogId,
                })
                if (replaced.error) throw new Error(replaced.error.message)
                resent += 1
                continue
              }
            }
            const { createCustomerDataTask } = await import('@/lib/customers/dataTasks')
            await createCustomerDataTask({
              companyId, customerId: notice.customer_id, actorUserId: input.actorUserId,
              taskType: 'contact_customer', priority: 'high', matchDescription: true, includeClosed: true, requirePersisted: true,
              description: `Mejlet om att kundportalen stängs kom inte fram (försök ${notice.attempts}). Kontrollera kundens e-postadress. Portalen är öppen tills ett nytt mejl har skickats. Karens från ${notice.grace_anchor_at}.`,
            })
          } catch {
            failed += 1
            log('notice_retry_failed', { companyId })
          }
        }
      }

      const closure = await input.rpc<{ mode?: string; accounts_closed?: number; identities_disabled?: number }>(
        'gridex_close_ceased_portal_access_v1',
        { p_company_id: companyId, p_actor_user_id: input.actorUserId, p_dry_run: input.dryRun },
      )
      if (closure.error) throw new Error(closure.error.message)

      const outcome: CompanyPortalRetentionOutcome = {
        companyId,
        ok: failed === 0,
        purge: { mode: purge.data?.mode ?? (input.dryRun ? 'dry_run' : 'execute'), summary: purge.data?.summary ?? null },
        notices: { due: due.length, recorded, failed, ...(undelivered ? { undelivered, resent } : {}) },
        closure: {
          mode: closure.data?.mode ?? (input.dryRun ? 'dry_run' : 'execute'),
          accountsClosed: closure.data?.accounts_closed ?? 0,
          identitiesDisabled: closure.data?.identities_disabled ?? 0,
          stages,
        },
      }
      outcomes.push(outcome)
      log('company_completed', { companyId, ok: outcome.ok, dryRun: input.dryRun, notices: outcome.notices, closure: outcome.closure })
    } catch (error) {
      const errorCode = errorCodeOf(error, 'portal_retention_company_failed')
      outcomes.push({ companyId, ok: false, errorCode })
      log('company_failed', { companyId, dryRun: input.dryRun, errorCode })
    }
  }
  return outcomes
}
