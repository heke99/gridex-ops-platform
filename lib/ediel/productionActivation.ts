// Vilka roller ett bolag kan få full produktion för (1.16e). Databasen prövar varje roll och meddelandetyp mot
// Edielportalens bevis och de tekniska kontrollerna (20261231881000). Inget meddelande skapas eller skickas här.
import { supabaseService } from '@/lib/supabase/service'
import { currentEdielCapabilityFingerprint } from '@/lib/ediel/capabilityFingerprint'

export type ProductionCapability = {
  actorRole: 'supplier' | 'esco'; messageFamily: 'PRODAT' | 'UTILTS'
  actorTestApproved: boolean; actorTestMessage: string; evidenceReference: string | null; approvedAt: string | null
  basis?: 'attested'; codes: string[]; routes: Array<{ id: string; name: string; receiverEdielId: string | null; preparedForApproval?: boolean }>; missing: string[]; ready: boolean
}
/** heldMessages: meddelanden som sändlåset har stoppat. Databasen köar dem igen när låset släpps, om just de raderna (heldDigest)
 * är bekräftade. ownChanges: egna uppgifter som har ändrats utan nytt godkännande. mayActivate: personen är superadmin. */
export type ProductionActivationOptions = { companyId: string; capabilities: ProductionCapability[]; heldMessages: number; heldDigest: string | null; ownChanges: string[]; mayActivate: boolean; completionRequired?: boolean }
/** Det som administratören väljer att provköra. Allt prövas på nytt mot databasen. */
export type ProductionSelection = { actorRole: string; messageFamily: string; messageCode: string; routeProfileId: string }

export const ROLE_LABEL = { supplier: 'Elhandlare', esco: 'Energitjänsteföretag' } as const
export const capabilityLabel = (item: Pick<ProductionCapability, 'actorRole' | 'messageFamily'>) => `${ROLE_LABEL[item.actorRole]}, ${item.messageFamily}`

const MISSING: Readonly<Record<string, string>> = {
  actor_test_not_approved: 'godkänt aktörstest från Edielportalen, eller en superadmins intyg',
  attested_legalEdielId: 'bolagets Ediel-id', attested_transportAgentEdielId: 'ombudets Ediel-id och fullmakt för rollen', attested_unbId: 'id i UNB', attested_edielAddresses: 'Ediel-adress i produktion', attested_systemName: 'system och version',
  release_not_verified: 'verifierad driftsättning av den version som körs',
  platform_not_ready: 'godkänd driftkontroll av plattformen',
  production_profile_missing: 'aktiv Ediel-profil för produktion',
  legal_identity_ambiguous: 'ett entydigt Ediel-id i produktion',
  production_role_missing: 'rollen registrerad i produktion',
  supplier_requirements_not_approved: 'ett nytt godkännande med balansansvarig och eSett: pausa bolaget och återuppta det',
  transport_agent_agreement_missing: 'ombudets avtal, fullmakt för rollen och Svenska kraftnäts godkännande',
  message_code_missing: 'minst en meddelandekod som bolaget får sända i rollen',
  production_route_missing: 'en aktiv produktionsrutt för meddelandetypen',
}
/** Här godkänner superadmin nätägarna, en gång för alla bolag. */
export const GRID_OWNER_APPROVAL = '/admin/ediel/certificate-trust/platform#send-approval'
export const ROUTE_OPENS_ITSELF = 'Vägen öppnas av sig själv när nätägarna är godkända. Du behöver inte skapa någon väg.'
export const missingText = (codes: readonly string[]) => codes.map((code) => MISSING[code] ?? code).join(', ')

export async function readProductionActivationOptions(companyId: string, actorUserId: string): Promise<ProductionActivationOptions> {
  let fingerprint: string | null = null
  // Utan byggets fingeravtryck svarar databasen att driftsättningen inte är verifierad.
  try { fingerprint = currentEdielCapabilityFingerprint() } catch { /* visas som saknad driftsättning */ }
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('ediel_production_activation_options_v1', { p_actor_user_id: actorUserId, p_company_id: companyId, p_capability_fingerprint: fingerprint })
  if (error) throw error
  const options = data as ProductionActivationOptions | null
  if (options?.companyId !== companyId || !Array.isArray(options.capabilities) || !Number.isInteger(options.heldMessages) || !Array.isArray(options.ownChanges) || (options.heldMessages > 0) !== Boolean(options.heldDigest)) throw new Error('Uppgifterna om bolagets roller kunde inte läsas.')
  return options
}

/** Sätter bolaget i drift i en enda databastransaktion (20261231883000). */
export async function activateCompanyProduction(input: {
  mode: 'approve' | 'resume' | 'complete'; actorUserId: string; companyId: string; expectedStateVersion: number | null
  configurationSnapshotId: string; readinessCheckId: string; dryRunId: string; heldDigest: string | null
}): Promise<{ included: string; requeuedMessages: number }> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  // Både intygsflödet och det manuella godkännandet går genom denna kontroll.
  const { pendingMeteringAccess, readProductionAttestation } = await import('./productionAttestation')
  const view = await readProductionAttestation(input.companyId, input.actorUserId)
  if (!pendingMeteringAccess(view)) throw new Error('Kontrollera SMTP-kontot för bolagets Ediel-brevlåda.')
  const { data, error } = await rpc('ediel_activate_company_production_v1', {
    p_mode: input.mode, p_actor_user_id: input.actorUserId, p_company_id: input.companyId, p_expected_state_version: input.expectedStateVersion,
    p_configuration_snapshot_id: input.configurationSnapshotId, p_readiness_check_id: input.readinessCheckId, p_dry_run_id: input.dryRunId,
    p_held_digest: input.heldDigest, p_capability_fingerprint: currentEdielCapabilityFingerprint(),
  })
  if (error) throw error
  const result = data as { companyId?: unknown; state?: unknown; included?: unknown; requeuedMessages?: unknown } | null
  if (result?.companyId !== input.companyId || result.state !== 'live' || typeof result.included !== 'string' || !Number.isInteger(result.requeuedMessages)) throw new Error('Svaret från databasen kunde inte läsas')
  // Ett fel efter godkännandet får inte dölja att det redan har lyckats.
  // Kvarvarande vägar prövas på nytt av det schemalagda jobbet.
  await import('@/lib/ediel/verifiedGridOwnerRoutes')
    .then(({ syncVerifiedGridOwnerRoutes }) => syncVerifiedGridOwnerRoutes({ companyId: input.companyId, timeMs: 10_000 }))
    .catch(() => console.error('[production-activation] verified routes could not be checked'))
  return { included: result.included, requeuedMessages: result.requeuedMessages as number }
}

/** Formulärets val: roll|meddelandetyp|kod och rutt. */
export function readProductionSelection(formData: FormData): ProductionSelection {
  const [actorRole = '', messageFamily = '', messageCode = ''] = String(formData.get('capability') ?? '').trim().split('|')
  const routeProfileId = String(formData.get('route_profile_id') ?? '').trim()
  if (!actorRole || !messageFamily || !messageCode || !routeProfileId) throw new Error('Välj roll, meddelandetyp och produktionsrutt.')
  return { actorRole, messageFamily, messageCode, routeProfileId }
}

/** Orsaken till att valet inte duger, eller null. */
export function selectionProblem(options: ProductionActivationOptions, selection: ProductionSelection): string | null {
  const item = options.capabilities.find((row) => row.actorRole === selection.actorRole && row.messageFamily === selection.messageFamily)
  if (!item) return 'Bolaget har inte den valda rollen.'
  if (item.ready !== true) return `${capabilityLabel(item)}: ${item.actorTestApproved ? '' : `${item.actorTestMessage} `}Saknas: ${missingText(item.missing)}.`
  if (!item.codes.includes(selection.messageCode)) return `${capabilityLabel(item)}: bolaget får inte sända ${selection.messageCode} i den rollen.`
  if (!item.routes.some((route) => route.id === selection.routeProfileId)) return `${capabilityLabel(item)}: rutten är inte en aktiv produktionsrutt för bolaget och meddelandetypen.`
  return null
}

/** Rollerna och meddelandetyperna som omfattas av godkännandet. */
export const readyCapabilities = (options: ProductionActivationOptions) => options.capabilities.filter((item) => item.ready === true)

const CHANGED: Readonly<Record<string, string>> = {
  company: 'bolagets Ediel-uppgifter', actor_profiles: 'aktörsuppgifterna', routes: 'rutterna', mailboxes: 'brevlådan', certificates: 'certifikaten',
}
export const changedText = (names: readonly string[]) => names.map((name) => CHANGED[name] ?? name).join(', ')
export type ProductionState = { state: string; state_version: number; first_live_send_approved_at: string | null; blocked_reason: string | null; pause_reason: string | null }

/** Bolagets läge. Det enda stället som läser det, alltid för ett bolag i taget. */
export async function readProductionState(companyId: string): Promise<ProductionState | null> {
  const { data, error } = await supabaseService.from('ediel_production_state').select('state,state_version,first_live_send_approved_at,blocked_reason,pause_reason').eq('company_id', companyId).maybeSingle()
  if (error) throw error
  return data as ProductionState | null
}
export type ProductionBlock = { state: string; text: string }

/** Varför bolaget inte är i drift, i klartext. */
export async function readProductionBlock(companyId: string): Promise<ProductionBlock> {
  const [row, event] = await Promise.all([
    readProductionState(companyId),
    supabaseService.from('ediel_go_live_events').select('metadata,created_at').eq('company_id', companyId).eq('event_type', 'configuration_change_blocked')
      .order('created_at', { ascending: false }).limit(1).maybeSingle(),
  ])
  if (event.error) throw event.error
  if (row?.state === 'live') return { state: 'live', text: 'Bolaget är i drift.' }
  if (row?.state === 'paused') return { state: 'paused', text: `Bolaget är pausat${row.pause_reason ? `: ${row.pause_reason}` : ''}. Pausen avslutas bara med Återuppta.` }
  if (row?.state !== 'blocked') return { state: row?.state ?? 'disabled', text: 'Bolaget är inte aktiverat för produktion än.' }
  if (row.blocked_reason !== 'configuration_changed') return { state: 'blocked', text: `Bolaget är spärrat: ${row.blocked_reason ?? 'ingen orsak är sparad'}` }
  const changed = (event.data?.metadata as { changed?: unknown } | null)?.changed
  const names = Array.isArray(changed) ? changedText(changed.map(String)) : ''
  return { state: 'blocked', text: names.length > 0
    ? `Bolaget är spärrat för att bolagets egna uppgifter har ändrats: ${names}. Kontrollera ändringen och godkänn bolaget på nytt.`
    : 'Bolaget är spärrat för att sparade uppgifter ändrades. Spärren sattes innan systemet skilde på bolagets egna ändringar och våra systemuppdateringar. Kontrollera uppgifterna och godkänn bolaget på nytt.' }
}
