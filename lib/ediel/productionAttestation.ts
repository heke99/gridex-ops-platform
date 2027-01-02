// r4456 25.14: superadmins intyg att aktörstesterna är godkända, utan bilaga. Databasen äger reglerna (20270120655001).
// När allt annat är klart provkörs bolaget och aktiveras. Saknas något ligger intyget kvar, och försöket görs om när
// en uppgift sparas och i den befintliga bakgrundskörningen. Inget meddelande skapas eller skickas här.
import { getCompanyProductionReadiness, runProductionDryRun, type ProductionReadinessResult } from '@/lib/ediel/productionReadiness'
import { GRID_OWNER_APPROVAL, ROLE_LABEL, ROUTE_OPENS_ITSELF, activateCompanyProduction, missingText, readProductionActivationOptions, readProductionState, type ProductionActivationOptions } from '@/lib/ediel/productionActivation'
import { verifiedMeteringSmtp } from '@/lib/ediel/gridOwnerMailbox'
import { syncVerifiedGridOwnerRoutes } from '@/lib/ediel/verifiedGridOwnerRoutes'
import { openCompanyProductionRoutes } from '@/lib/ediel/productionRouteOpening'
import { supabaseService } from '@/lib/supabase/service'

export type AttestedIdentity = {
  approvalFormVersion?: number
  legalEdielId?: string; transportAgentEdielId?: string | null; unbId?: string; unbEdielIds?: string[]; edielAddresses?: string[]; systemName?: string; systemVersion?: string
}
export type ProductionAttestation = {
  id: string; actorRole: 'supplier' | 'esco'; messageFamily: 'PRODAT' | 'UTILTS'; attestedAt: string; attestedByName: string | null; identity: AttestedIdentity
  reference: string | null; note: string | null; testedOn: string | null; heldDigest: string | null; settledAt: string | null; endedAt: string | null; endedReason: string | null; endedByName: string | null
  bindings: Array<{ key: string; value: unknown; boundAt: string; registeredByName: string | null }>
}
export type ProductionAttestationView = {
  companyId: string; mayAttest: boolean; digest: string
  items: Array<{ actorRole: 'supplier' | 'esco'; messageFamily: 'PRODAT' | 'UTILTS'; identity: AttestedIdentity; approved: boolean; basis: 'attested' | null }>
  platform: Array<{ type: 'TGT' | 'RESTORE_REPLAY'; met: boolean; basis: 'attested' | null }>
  attestations: ProductionAttestation[]
}
/** En sak som återstår, med länk till sidan där den fylls i. */
export type ApprovalGap = { text: string; href: string }
export type ApprovalOutcome = { status: 'live'; included: string | null; gaps?: ApprovalGap[]; waiting?: string } | { status: 'waiting'; gaps: ApprovalGap[] }

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)
  if (error) throw error
  return data as T
}

export async function readProductionAttestation(companyId: string, actorUserId: string): Promise<ProductionAttestationView> {
  const view = await rpc<ProductionAttestationView | null>('ediel_production_attestation_view_v1', { p_actor_user_id: actorUserId, p_company_id: companyId })
  if (view?.companyId !== companyId || !Array.isArray(view.items) || !Array.isArray(view.attestations)) throw new Error('Intygen kunde inte läsas.')
  return view
}

/** Bolagens aktörstester som är intygade utan bilaga. Portalens rader läses för sig. */
export async function readAttestedActorTests(companyIds: string[]): Promise<Array<{ company_id: string; actor_role: string; message_family: string }>> {
  if (companyIds.length === 0) return []
  try {
    return await rpc('ediel_attested_actor_tests_v1', { p_company_ids: companyIds }) ?? []
  } catch (error) {
    // Innan databasen har fått funktionen finns inga intyg.
    if ((error as { code?: string }).code === 'PGRST202') return []
    throw error
  }
}

export function withdrawProductionAttestation(input: { actorUserId: string; companyId: string; reason: string }): Promise<number> {
  return rpc('ediel_withdraw_attestation_v1', { p_actor_user_id: input.actorUserId, p_company_id: input.companyId, p_reason: input.reason })
}

function optionHref(code: string, companyId: string): string {
  if (code === 'attested_systemName' || code === 'actor_test_not_approved') return '/admin/ediel/readiness#nya-affarer'
  if (code === 'attested_edielAddresses') return `/admin/companies/${companyId}#ediel-actor`
  if (code === 'attested_transportAgentEdielId' || code === 'attested_unbId' || code === 'transport_agent_agreement_missing') return `/admin/ediel/ombud?company=${companyId}`
  if (code === 'production_route_missing') return GRID_OWNER_APPROVAL
  if (code === 'release_not_verified' || code === 'platform_not_ready') return '/admin/system-health'
  return `/admin/ediel/ny-elhandlare?company=${companyId}`
}
// Kontrollens texter är skrivna för felsökning. Här räcker det med vad som saknas. Andra hinder visas med kontrollens egen text.
const PLAIN: ReadonlyArray<[RegExp, string]> = [
  [/^brp_/, 'Balansansvarig för produktion saknas eller är inte aktiv.'],
  [/^esett_/, 'eSett är inte klart.'],
  [/^contact_email/, 'Kontaktperson med e-post saknas.'],
  [/^company_not_active/, 'Bolaget är inte aktivt.'],
  [/^mailbox_|^production_mailbox_/, 'Brevlådan för produktion är inte klar.'],
  [/^production_prodat_route_missing|^production_smime_no_prodat_route/, 'Produktionsrutt för PRODAT saknas.'],
  [/certificate/, 'Mottagarens certifikat saknas eller gäller inte.'],
  [/^production_actor_missing|^production_ediel_id_missing/, 'Bolagets aktörsprofil för produktion saknas.'],
]
const issueText = (issue: { code: string; message: string }) => PLAIN.find(([code]) => code.test(issue.code))?.[1] ?? issue.message
function issueHref(issue: { code: string; area: string }, companyId: string): string {
  if (issue.code.startsWith('brp_')) return `/admin/companies/${companyId}#brp`
  if (issue.code.startsWith('esett_')) return `/admin/platform/actor-testing/${companyId}`
  if (issue.code.startsWith('contact_') || issue.code.startsWith('operations_contact') || issue.code.startsWith('company_')) return `/admin/companies/${companyId}#company-profile`
  if (issue.area === 'mailbox') return `/admin/companies/${companyId}#ediel-actor`
  if (issue.code.includes('certificate')) return '/admin/ediel/certificates'
  if (issue.area === 'route') return `/admin/platform/go-live/${companyId}/route-wizard`
  if (issue.code.startsWith('external_certification') || issue.area === 'tests') return `/admin/platform/go-live/${companyId}#godkann-for-produktion`
  return `/admin/companies/${companyId}#ediel-actor`
}

function addIssues(gaps: Map<string, ApprovalGap>, issues: ProductionReadinessResult['blockingIssues'], companyId: string) {
  // Sammanfattningen av samma hinder visas bara när inget annat förklarar stoppet.
  const own = issues.filter((issue) => issue.code !== 'required_tests_missing')
  for (const issue of own.length > 0 || gaps.size > 0 ? own : issues) gaps.set(issueText(issue), { text: issueText(issue), href: issueHref(issue, companyId) })
}

/** Visas för ett bolag som är både elhandlare och energitjänst. */
export const SERVICE_METERING_WAITS = 'Energitjänst, mätvärden: väntar. Nätägarnas väg för mätvärden används av elhandlaren. Energitjänsten kan inte hämta mätvärden förrän den har en egen väg. Elhandlaren påverkas inte och du behöver inte göra något.'

// Brister som hör till en viss roll och meddelandetyp, inte till hela bolaget.
const OWN_CODES: readonly string[] = ['message_code_missing', 'production_route_missing', 'actor_test_not_approved']

/** Energitjänstens mätvärden saknar en egen väg och vägen är elhandlarens. Bara det får vänta. Rollens alla andra brister stoppar som förut. */
export function serviceMeteringWaits(options: ProductionActivationOptions, selection: readonly string[]): boolean {
  const metering = (role: string) => options.capabilities.find((row) => row.actorRole === role && row.messageFamily === 'UTILTS')
  const own = metering('esco'), supplier = metering('supplier')
  if (!own || !supplier || !selection.includes('esco|UTILTS') || !(supplier.ready || selection.includes('supplier|UTILTS'))) return false
  return own.missing.includes('production_route_missing')
    && own.missing.every((code) => code === 'production_route_missing' || (!OWN_CODES.includes(code) && supplier.missing.includes(code)))
}

/** Allt som återstår innan de intygade rollerna kan sättas i drift. */
export function approvalGaps(input: {
  companyId: string; selection: readonly string[]; heldDigest: string | null; options: ProductionActivationOptions; readiness: ProductionReadinessResult | null
}): ApprovalGap[] {
  const { companyId, options } = input
  const gaps = new Map<string, ApprovalGap>()
  const waits = serviceMeteringWaits(options, input.selection)
  for (const chosen of input.selection) {
    if (waits && chosen === 'esco|UTILTS') continue
    const [role, family] = chosen.split('|')
    const item = options.capabilities.find((row) => row.actorRole === role && row.messageFamily === family)
    const missing = item ? item.missing : ['production_role_missing']
    for (const code of missing) {
      // Rollen och meddelandetypen står med bara när saken gäller just den.
      const own = OWN_CODES.includes(code) ? ` (${ROLE_LABEL[role as keyof typeof ROLE_LABEL]}, ${family})` : ''
      const text = code === 'production_route_missing'
        ? `Väntar på nätägarna${own}. ${ROUTE_OPENS_ITSELF}` : `Saknas: ${missingText([code])}${own}.`
      gaps.set(text, { text, href: optionHref(code, companyId) })
    }
  }
  if (options.heldDigest !== input.heldDigest && options.heldDigest !== null) {
    const text = `Spärren har stoppat ${options.heldMessages} meddelanden. Kontrollera dem och godkänn igen, så att de får köas.`
    gaps.set(text, { text, href: `/admin/platform/go-live/${companyId}#godkann-for-produktion` })
  }
  addIssues(gaps, input.readiness?.blockingIssues ?? [], companyId)
  return [...gaps.values()]
}

// En redan förberedd väg kan saknas i listan över nya kandidater.
// Kontrollera alla väntande intyg, även om en annan roll valdes i panelen.
export function pendingMeteringAccess(view: ProductionAttestationView) {
  return view.attestations.every(a => {
    if (a.endedAt || a.settledAt || a.identity.approvalFormVersion !== 2 || a.messageFamily !== 'UTILTS') return true
    const matches = view.items.filter(i => i.actorRole === a.actorRole && i.messageFamily === a.messageFamily)
    const addresses = matches[0]?.identity.edielAddresses
    try {
      return matches.length === 1 && addresses?.length === 1 && !!verifiedMeteringSmtp(addresses[0])
    } catch { return false }
  })
}

/** Kontot jämförs på servern. Varken adress eller lösenord visas. */
export const meteringMailGap = (companyId: string): ApprovalGap => ({ text: 'Kontrollera Ediel-brevlådan och SMTP-kontot för mätvärden.', href: `/admin/companies/${companyId}#ediel-actor` })

/** Öppnar rutterna, kontrollerar allt, provkör utan utskick och aktiverar. Varje steg prövas igen i databasen. */
export async function finishProductionApproval(input: {
  companyId: string; actorUserId: string; selection: readonly string[]; heldDigest: string | null; routeTimeMs?: number
}): Promise<ApprovalOutcome> {
  const { companyId, actorUserId, selection, heldDigest } = input
  const state = await readProductionState(companyId)
  if (state?.state === 'paused') return { status: 'waiting', gaps: [{ text: 'Bolaget är pausat. Avsluta pausen med Återuppta.', href: `/admin/platform/go-live/${companyId}#godkann-bolaget` }] }
  const live = state?.state === 'live' && Boolean(state.first_live_send_approved_at)
  // Ett uteblivet svar får inte göra att den äldre rutinkontrollen öppnar en väg
  // som hör till ett nytt godkännande. Läs därför intyget oberoende av ruttsvaret.
  const unavailable: ApprovalOutcome = { status: 'waiting', gaps: [{ text: 'Nätägarens väg kunde inte kontrolleras. Försök igen.',
    href: `/admin/platform/go-live/${companyId}#godkann-bolaget` }] }
  const view = live ? null : await readProductionAttestation(companyId, actorUserId).catch(() => null)
  if (!live && !view) return unavailable
  const managed = (view?.attestations ?? []).filter(a => !a.endedAt && !a.settledAt && a.identity.approvalFormVersion === 2)
  const managedFamilies = managed.map(a => a.messageFamily)
  if (view && !pendingMeteringAccess(view)) {
    return { status: 'waiting', gaps: [meteringMailGap(companyId)] }
  }
  // Ett bolag i drift kan ha fått ytterligare en meddelandefamilj godkänd.
  const checked = await syncVerifiedGridOwnerRoutes({ companyId, actorUserId: live ? undefined : actorUserId, timeMs: (input.routeTimeMs ?? 20_000) / 2 })
    .catch(() => console.error('[production-attestation] verified route preparation failed'))
  if (managedFamilies.length && (!checked || checked.failed > 0)) return unavailable
  // Rutterna öppnas före aktiveringen, för en ändrad rutt spärrar ett bolag i drift.
  if (!live) await openCompanyProductionRoutes({ companyId, actorUserId, managedFamilies, limit: 50, timeMs: input.routeTimeMs ?? 20_000 })
    .catch((error: unknown) => console.error('[production-attestation] routes could not be opened', { companyId, error }))
  const options = await readProductionActivationOptions(companyId, actorUserId)
  const waits = serviceMeteringWaits(options, selection)
  const waiting = waits ? { waiting: SERVICE_METERING_WAITS } : {}
  // Bolaget kan vara i drift för en roll medan den nyvalda rollen saknar något. Det ska synas i svaret.
  if (live && !options.completionRequired) return { status: 'live', included: null, gaps: approvalGaps({ companyId, selection, heldDigest: options.heldDigest, options, readiness: null }), ...waiting }
  let readiness = await getCompanyProductionReadiness(companyId, { checkedBy: actorUserId })
  const gaps = approvalGaps({ companyId, selection, heldDigest, options, readiness })
  if (gaps.length > 0) return { status: 'waiting', gaps }

  const ready = selection.find((item) => !(waits && item === 'esco|UTILTS'))
  // Väntar det enda som valdes finns inget att aktivera.
  if (!ready) return { status: 'waiting', gaps: [{ text: SERVICE_METERING_WAITS, href: `/admin/platform/go-live/${companyId}#godkann-for-produktion` }] }
  const [actorRole, messageFamily] = ready.split('|')
  const chosen = options.capabilities.find((row) => row.actorRole === actorRole && row.messageFamily === messageFamily)!
  const dryRun = await runProductionDryRun(companyId, actorUserId, { actorRole, messageFamily, messageCode: chosen.codes[0], routeProfileId: chosen.routes[0].id })
  readiness = await getCompanyProductionReadiness(companyId, { checkedBy: actorUserId, persist: true })
  const late = new Map<string, ApprovalGap>()
  addIssues(late, [...dryRun.blockingIssues, ...readiness.blockingIssues], companyId)
  if (late.size > 0) return { status: 'waiting', gaps: [...late.values()] }
  if (!readiness.latestCheck.id || !readiness.latestDryRun.id || !readiness.configurationSnapshot.id) throw new Error('Kontrollen är ofullständig.')
  const done = await activateCompanyProduction({
    mode: live ? 'complete' : 'approve', actorUserId, companyId, expectedStateVersion: state?.state_version ?? null, configurationSnapshotId: readiness.configurationSnapshot.id,
    readinessCheckId: readiness.latestCheck.id, dryRunId: readiness.latestDryRun.id, heldDigest: options.heldDigest,
  })
  return { status: 'live', included: done.included, ...waiting }
}

/** Superadmins tryck på Godkänn för produktion. */
export async function attestProduction(input: {
  companyId: string; actorUserId: string; selection: string[]; shownDigest: string; platform: string[]; heldDigest: string | null
  reference: string | null; note: string | null; testedOn: string | null
}): Promise<ApprovalOutcome> {
  const saved = await rpc<{ companyId?: string } | null>('ediel_attest_production_v1', {
    p_actor_user_id: input.actorUserId, p_company_id: input.companyId, p_selection: input.selection, p_shown_digest: input.shownDigest,
    p_details: { reference: input.reference, note: input.note, testedOn: input.testedOn }, p_platform: input.platform, p_held_digest: input.heldDigest,
  })
  if (saved?.companyId !== input.companyId) throw new Error('Svaret från databasen kunde inte läsas')
  return finishProductionApproval(input)
}

type Pending = { company_id: string; actor_user_id: string; selection: string[]; held_digest: string | null }

/** Försöker igen för bolag med ett intyg som inte är i drift. Ett bolag som fallerar stoppar inte nästa. */
export async function retryPendingProductionApprovals(input: { companyId?: string | null; timeMs?: number } = {}): Promise<{ activated: number; waiting: number; failed: number; remaining: number }> {
  const result = { activated: 0, waiting: 0, failed: 0, remaining: 0 }
  const deadline = Date.now() + (input.timeMs ?? 60_000)
  const rows = await rpc<Pending[] | null>('ediel_pending_production_attestations_v1', { p_company_id: input.companyId ?? null }) ?? []
  // Kön börjar på olika ställen, så att ett bolag som väntar länge inte tränger ut de andra.
  const start = rows.length > 0 ? Math.floor(Date.now() / 600_000) % rows.length : 0
  for (const row of [...rows.slice(start), ...rows.slice(0, start)]) {
    if (Date.now() >= deadline) { result.remaining += 1; continue }
    try {
      const outcome = await finishProductionApproval({ companyId: row.company_id, actorUserId: row.actor_user_id, selection: row.selection, heldDigest: row.held_digest, routeTimeMs: 10_000 })
      result[outcome.status === 'live' ? 'activated' : 'waiting'] += 1
    } catch (error) {
      result.failed += 1
      console.error('[production-attestation] retry failed', { companyId: row.company_id, error })
    }
  }
  return result
}
