// Rättningsplanen steg 4 spår A: sex grindindata, en skrivare var.
// - releasekvitto: CI via skyddad endpoint (recordEdielCapabilityReleaseReceipt)
// - självtestbevis: runEdielCapabilitySelfTest
// - bolagets beredskap: hälsocronen (refreshEdielCompanyGateReadiness)
// - kapabiliteter och identitet: adminåtgärd med revisionslogg
// - LIMITED_PILOT: recordLimitedPilotEvidence (databasen avvisar andra skrivare)
// Alla bolagsdata skrivs med obligatoriskt company_id via SECURITY DEFINER-RPC.
import { supabaseService } from '@/lib/supabase/service'
import { configuredEdielAutomationActorId } from '@/lib/ediel/automationActor'
import { currentEdielCapabilityComponents, computeEdielCapabilityFingerprint } from '@/lib/ediel/capabilityFingerprint'
import { EDIEL_RULE_EDITION_PUBLISHED } from '@/lib/ediel/ruleEditionPublished.generated'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc(name, args)
  if (error) throw new Error(error.message ?? `${name}_failed`)
  return data as T
}

function requireCompany(companyId: string): string {
  const value = String(companyId ?? '').trim()
  if (!UUID.test(value)) throw new Error('ediel_gate_company_required')
  return value
}

function requireReason(reason: string): string {
  const value = String(reason ?? '').trim()
  if (value.length < 3) throw new Error('ediel_gate_reason_required')
  return value
}

/** CI:s releasekvitto. Servern räknar själv fingeravtrycket ur det bygge som
 * körs; CI lämnar bara release-SHA, körnings-id och deploy-id. */
export async function recordEdielCapabilityReleaseReceipt(input: {
  releaseEvidence?: unknown
  releaseSha: string
  ciRunId: string
  deploymentId: string
  environment: 'preview' | 'staging' | 'production'
}) {
  if (!/^[0-9a-f]{40}$/.test(input.releaseSha)) throw new Error('ediel_release_receipt_invalid')
  if (!input.ciRunId?.trim() || !input.deploymentId?.trim()) throw new Error('ediel_release_receipt_invalid')
  if (!['preview', 'staging', 'production'].includes(input.environment)) throw new Error('ediel_release_receipt_invalid')
  const components = currentEdielCapabilityComponents()
  const capabilityFingerprint = computeEdielCapabilityFingerprint(components)
  const data = await call<{ id: string; capabilityFingerprint: string }>('ediel_record_capability_release_receipt_v1', {
    p_release_sha: input.releaseSha,
    p_ci_run_id: input.ciRunId.trim(),
    p_deployment_id: input.deploymentId.trim(),
    p_environment: input.environment,
    p_capability_fingerprint: capabilityFingerprint,
    p_components: input.releaseEvidence === undefined ? components : { ...components, releaseEvidence: input.releaseEvidence },
  })
  if (data?.capabilityFingerprint !== capabilityFingerprint) throw new Error('ediel_release_receipt_unconfirmed')
  return { receiptId: data.id, capabilityFingerprint, components }
}

export type EdielSelfTestCheck = { id: string; ok: boolean; detail?: string }

/** Självtestet: prövar det som går att pröva i den körande deployen och skriver
 * självtestbeviset för fingeravtrycket. Databasen lägger själv till kravet på
 * ett CI-kvitto för samma fingeravtryck. */
export async function runEdielCapabilitySelfTest(environment: 'test' | 'production' = 'production') {
  const checks: EdielSelfTestCheck[] = []
  let capabilityFingerprint: string
  try {
    capabilityFingerprint = computeEdielCapabilityFingerprint(currentEdielCapabilityComponents())
    checks.push({ id: 'build_identity', ok: true })
  } catch {
    // Utan byggidentitet finns inget fingeravtryck att skriva bevis för.
    return { result: 'failed' as const, capabilityFingerprint: null, checks: [{ id: 'build_identity', ok: false }] }
  }
  const { readEdielRuleEditionReadiness } = await import('@/lib/ediel/ruleEditionReadiness')
  try {
    const edition = await readEdielRuleEditionReadiness()
    checks.push({ id: 'rule_edition', ok: edition.status === 'match', detail: edition.status })
  } catch (error) {
    checks.push({ id: 'rule_edition', ok: false, detail: error instanceof Error ? error.message : 'unreadable' })
  }
  checks.push({ id: 'rule_edition_hash', ok: /^[0-9a-f]{64}$/.test(EDIEL_RULE_EDITION_PUBLISHED.dataHash) })
  const data = await call<{ id: string; result: 'passed' | 'failed'; checks: EdielSelfTestCheck[] }>('ediel_record_capability_self_test_v1', {
    p_environment: environment, p_capability_fingerprint: capabilityFingerprint, p_checks: checks,
  })
  return { result: data.result, capabilityFingerprint, checks: data.checks, selfTestId: data.id }
}

export type EdielCompanyGateCheck = { id: string; ok: boolean; action: string }

/** Hälsocronens skrivning av bolagets beredskap. Automationsaktören prövas mot
 * just detta bolag; varje blockerande post anger den åtgärd som stänger den. */
export async function refreshEdielCompanyGateReadiness(companyIdInput: string, environment: 'test' | 'production' = 'production') {
  const companyId = requireCompany(companyIdInput)
  const capabilityFingerprint = computeEdielCapabilityFingerprint(currentEdielCapabilityComponents())
  let automationActorId: string | null = null
  try { automationActorId = configuredEdielAutomationActorId() } catch { automationActorId = null }
  const data = await call<{ ready: boolean; checks: EdielCompanyGateCheck[] }>('ediel_record_company_gate_readiness_v1', {
    p_company_id: companyId, p_environment: environment, p_capability_fingerprint: capabilityFingerprint, p_automation_actor_id: automationActorId,
  })
  return { companyId, ready: data.ready === true, checks: data.checks ?? [] }
}

/** Kör självtest och bolagsberedskap för alla bolag med aktiv Ediel-profil. */
export async function runEdielCapabilityHealth(environment: 'test' | 'production' = 'production') {
  const selfTest = await runEdielCapabilitySelfTest(environment)
  if (!selfTest.capabilityFingerprint) return { selfTest, companies: [] }
  // service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: beredskapscronen listar alla bolag med aktiv Ediel-profil; varje bolag prövas sedan för sig.
  const { data, error } = await supabaseService
    .from('tenant_ediel_profiles')
    .select('company_id')
    .eq('environment', environment)
    .eq('is_enabled', true)
  if (error) throw error
  const companyIds = [...new Set(((data ?? []) as Array<{ company_id?: unknown }>).map((row) => String(row.company_id ?? '')).filter((id) => UUID.test(id)))]
  const companies = []
  for (const companyId of companyIds) {
    try {
      companies.push(await refreshEdielCompanyGateReadiness(companyId, environment))
    } catch (error) {
      companies.push({ companyId, ready: false, checks: [], error: error instanceof Error ? error.message : 'gate_readiness_failed' })
    }
  }
  return { selfTest, companies }
}

/** Adminåtgärd: slå på eller av en meddelandekapabilitet. Loggas i databasen. */
export async function adminSetEdielMessageCapability(input: {
  companyId: string; actorUserId: string; environment: 'test' | 'production'; family: string; code: string;
  subtype?: string | null; direction: 'inbound' | 'outbound' | 'both'; enabled: boolean; reason: string
}) {
  const companyId = requireCompany(input.companyId)
  if (!UUID.test(input.actorUserId)) throw new Error('ediel_gate_actor_required')
  return call<{ companyId: string; active: boolean }>('ediel_admin_set_message_capability_v1', {
    p_company_id: companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment,
    p_family: input.family.trim().toUpperCase(), p_code: input.code.trim().toUpperCase(), p_subtype: input.subtype?.trim() || null,
    p_direction: input.direction, p_enabled: input.enabled, p_reason: requireReason(input.reason),
  })
}

/** Adminåtgärd: sätt bolagets juridiska Ediel-id. Loggas i databasen. */
export async function adminSetEdielActorIdentifier(input: {
  companyId: string; actorUserId: string; environment: 'test' | 'production'; marketActorId: string; edielId: string; reason: string
}) {
  const companyId = requireCompany(input.companyId)
  if (!UUID.test(input.actorUserId) || !UUID.test(input.marketActorId)) throw new Error('ediel_gate_actor_required')
  if (!/^[0-9]{5,35}$/.test(input.edielId.trim())) throw new Error('ediel_gate_ediel_id_invalid')
  return call<{ companyId: string; edielId: string }>('ediel_admin_set_actor_identifier_v1', {
    p_company_id: companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment,
    p_actor_id: input.marketActorId, p_ediel_id: input.edielId.trim(), p_reason: requireReason(input.reason),
  })
}

/** Pilotbevisets enda skrivare. Kräver ett verkligt sänt produktionsmeddelande. */
export async function recordLimitedPilotEvidence(input: {
  companyId: string; messageId: string; actorUserId: string; externalReference: string; evidenceDocumentReference: string; validUntil?: string | null
}) {
  const companyId = requireCompany(input.companyId)
  if (!UUID.test(input.messageId) || !UUID.test(input.actorUserId)) throw new Error('ediel_limited_pilot_invalid')
  if (!input.externalReference?.trim() || !input.evidenceDocumentReference?.trim()) throw new Error('ediel_limited_pilot_invalid')
  return call<string>('ediel_record_limited_pilot_evidence_v1', {
    p_company_id: companyId, p_message_id: input.messageId, p_actor_user_id: input.actorUserId,
    p_external_reference: input.externalReference.trim(), p_evidence_document_reference: input.evidenceDocumentReference.trim(),
    p_valid_until: input.validUntil ?? null,
  })
}
