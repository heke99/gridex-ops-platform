// r4456 25.14: superadmins intyg att aktörstesterna är godkända, utan bilaga. Databasen äger reglerna (20270120655001).
// När allt annat är klart provkörs bolaget och aktiveras. Saknas något ligger intyget kvar, och försöket görs om när
// en uppgift sparas och i den befintliga bakgrundskörningen. Inget meddelande skapas eller skickas här.
import { randomUUID } from 'node:crypto'
import { resolveCanonicalActorContext } from '@/lib/ediel/core/actorRegistry'
import { processActorRole, routeActorBinding } from '@/lib/ediel/core/marketRole'
import { validateRouteDeclaredApplicationReference } from '@/lib/ediel/core/applicationReferenceResolver'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { getCompanyProductionReadiness, runProductionDryRun, type ProductionReadinessResult } from '@/lib/ediel/productionReadiness'
import { ROLE_LABEL, activateCompanyProduction, missingText, readProductionActivationOptions, readProductionState, type ProductionActivationOptions } from '@/lib/ediel/productionActivation'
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
export type ApprovalOutcome = { status: 'live'; included: string | null; gaps?: ApprovalGap[] } | { status: 'waiting'; gaps: ApprovalGap[] }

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
  if (code === 'production_route_missing') return `/admin/platform/go-live/${companyId}/route-wizard`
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

/** Allt som återstår innan de intygade rollerna kan sättas i drift. */
export function approvalGaps(input: {
  companyId: string; selection: readonly string[]; heldDigest: string | null; options: ProductionActivationOptions; readiness: ProductionReadinessResult | null
}): ApprovalGap[] {
  const { companyId, options } = input
  const gaps = new Map<string, ApprovalGap>()
  for (const chosen of input.selection) {
    const [role, family] = chosen.split('|')
    const item = options.capabilities.find((row) => row.actorRole === role && row.messageFamily === family)
    const missing = item ? item.missing : ['production_role_missing']
    for (const code of missing) {
      // Rollen och meddelandetypen står med bara när saken gäller just den.
      const own = ['message_code_missing', 'production_route_missing', 'actor_test_not_approved'].includes(code) ? ` (${ROLE_LABEL[role as keyof typeof ROLE_LABEL]}, ${family})` : ''
      const text = `Saknas: ${missingText([code])}${own}.`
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
  // Två väntande intyg kräver ett gemensamt beslut. Databasen kan annars ta med en roll som inte valdes.
  const pending = managed.filter(a => a.messageFamily === 'PRODAT')
  const joint = !live && ['supplier', 'esco'].every(role => pending.some(a => a.actorRole === role))
  const paired = selection.filter(key => key === 'supplier|PRODAT' || key === 'esco|PRODAT')
  if (joint && (pending.length !== 2 || paired.length !== 2 || new Set(paired).size !== 2)) {
    return { status: 'waiting', gaps: [{ text: 'Två PRODAT-intyg väntar. Kontrollera och välj båda rollerna tillsammans.',
      href: '/admin/platform/go-live/' + companyId + '#godkann-bolaget' }] }
  }
  if (view && !pendingMeteringAccess(view)) {
    return { status: 'waiting', gaps: [{ text: 'Kontrollera Ediel-brevlådan och SMTP-kontot för mätvärden.',
      href: `/admin/companies/${companyId}#ediel-actor` }] }
  }
  // Ett bolag i drift kan ha fått ytterligare en meddelandefamilj godkänd.
  const checked = await syncVerifiedGridOwnerRoutes({ companyId, actorUserId: live ? undefined : actorUserId, timeMs: (input.routeTimeMs ?? 20_000) / 2 })
    .catch(() => console.error('[production-attestation] verified route preparation failed'))
  if (managedFamilies.length && (!checked || checked.failed > 0)) return unavailable
  // Rutterna öppnas före aktiveringen, för en ändrad rutt spärrar ett bolag i drift.
  if (!live) await openCompanyProductionRoutes({ companyId, actorUserId, managedFamilies, limit: 50, timeMs: input.routeTimeMs ?? 20_000 })
    .catch((error: unknown) => console.error('[production-attestation] routes could not be opened', { companyId, error }))
  const options = await readProductionActivationOptions(companyId, actorUserId)
  // Bolaget kan vara i drift för en roll medan den nyvalda rollen saknar något. Det ska synas i svaret.
  if (live && !options.completionRequired) return { status: 'live', included: null, gaps: approvalGaps({ companyId, selection, heldDigest: options.heldDigest, options, readiness: null }) }
  let readiness = await getCompanyProductionReadiness(companyId, { checkedBy: actorUserId })
  const gaps = approvalGaps({ companyId, selection, heldDigest, options, readiness })
  if (gaps.length > 0) return { status: 'waiting', gaps }

  const trialGroupId = joint ? randomUUID() : null
  const trials = joint ? paired : selection.slice(0, 1)
  const snapshot = readiness.configurationSnapshot
  const receipts = new Set([readiness.latestDryRun.id])
  if (!trials.length) return unavailable
  for (const key of trials) {
    const chosen = options.capabilities.find(row => row.actorRole + '|' + row.messageFamily === key)
    if (!chosen?.ready || !chosen.actorTestApproved || !chosen.codes.length) return unavailable
    const { actorRole, messageFamily } = chosen
    const route = joint ? chosen.routes.find(r => r.preparedForApproval && r.receiverEdielId) : chosen.routes[0]
    if (!route) return { status: 'waiting', gaps: [{ text: 'Verifierad mottagarväg saknas för ' + ROLE_LABEL[actorRole] + ', ' + messageFamily + '.',
      href: '/admin/platform/go-live/' + companyId + '#godkann-bolaget' }] }
    let messageCode = chosen.codes[0]
    let proof: { trialGroupId: string; trialId: string; routeVersion: string } | undefined
    if (trialGroupId) {
      const role = actorRole === 'esco' ? 'energy_service_company' : 'supplier'
      const actor = await resolveCanonicalActorContext('production', companyId, role, messageFamily)
      const { data: row, error } = await tenantSelect(companyId, 'ediel_route_profiles',
        'actor_setting_id,metadata,receiver_ediel_id,application_reference,message_code,route_version')
        .eq('environment','production').eq('id',route.id).eq('message_family',messageFamily)
        .eq('production_mode','shadow').eq('is_active',true).eq('is_enabled',true).maybeSingle<{
          actor_setting_id: string | null; metadata: unknown; receiver_ediel_id: string | null; application_reference: string | null
          message_code: string | null; route_version: number
        }>()
      if (error || !row || actor.actorRole !== role || routeActorBinding(row) !== actor.actor.id ||
          row.receiver_ediel_id !== route.receiverEdielId || !Number.isSafeInteger(row.route_version) ||
          (role === 'supplier' && !row.message_code && chosen.codes.length > 1)) return unavailable
      messageCode = row.message_code ?? messageCode
      if (!chosen.codes.includes(messageCode) || processActorRole(row.application_reference) !== role ||
          !validateRouteDeclaredApplicationReference({ messageFamily, businessCode: messageCode,
            routeProfile: { applicationReference: row.application_reference } }).ok) return unavailable
      proof = { trialGroupId, trialId: randomUUID(), routeVersion: String(row.route_version) }
    }
    const trial = { actorRole, messageFamily, messageCode, routeProfileId: route.id, ...proof }
    const dryRun = await runProductionDryRun(companyId, actorUserId, trial)
    readiness = await getCompanyProductionReadiness(companyId, { checkedBy: actorUserId, persist: true, ...(proof && { prodatTrial: trial }) })
    const late = new Map<string, ApprovalGap>()
    addIssues(late, [...dryRun.blockingIssues, ...readiness.blockingIssues], companyId)
    if (late.size > 0) return { status: 'waiting', gaps: [...late.values()] }
    if (!proof) continue
    const { id, metadata } = readiness.latestDryRun
    const preview = metadata?.previewMetadata as Record<string, unknown> | undefined
    const saved = preview?.selection as Record<string, unknown> | undefined
    if (!dryRun.success || !id || receipts.has(id) || metadata?.success !== true ||
        readiness.configurationSnapshot.id !== snapshot.id || readiness.configurationSnapshot.hash !== snapshot.hash ||
        preview?.productionRouteProfileId !== route.id || preview.productionProdatRouteProfileId !== route.id ||
        readiness.summary.activeProductionProdatRouteProfileId !== route.id || preview.receiverSubAddress !== readiness.summary.receiverSubAddress ||
        saved?.actorRole !== actorRole || saved.messageFamily !== messageFamily ||
        saved.messageCode !== messageCode || saved.routeProfileId !== route.id || saved.trialGroupId !== proof.trialGroupId ||
        saved.trialId !== proof.trialId || saved.routeVersion !== proof.routeVersion) return unavailable
    receipts.add(id)
  }
  if (!readiness.latestCheck.id || !readiness.latestDryRun.id || !readiness.configurationSnapshot.id) throw new Error('Kontrollen är ofullständig.')
  const done = await activateCompanyProduction({
    mode: live ? 'complete' : 'approve', actorUserId, companyId, expectedStateVersion: state?.state_version ?? null, configurationSnapshotId: readiness.configurationSnapshot.id,
    readinessCheckId: readiness.latestCheck.id, dryRunId: readiness.latestDryRun.id, heldDigest: options.heldDigest,
  })
  return { status: 'live', included: done.included }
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
