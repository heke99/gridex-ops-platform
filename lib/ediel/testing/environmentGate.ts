import { readAllRows } from '@/lib/db/completeRead'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { supabaseService } from '@/lib/supabase/service'
import { getCompanyProductionReadiness } from '@/lib/ediel/productionReadiness'

export type EdielEnvironmentType = 'tgt_test' | 'agt_test' | 'bilateral_test' | 'production'

export type EdielEnvironmentGateResult = {
  ok: boolean
  environmentType: EdielEnvironmentType
  blockingIssues: string[]
  warnings: string[]
}

function normalizeEnvironmentType(value?: string | null): EdielEnvironmentType {
  if (value === 'production' || value === 'bilateral_test' || value === 'tgt_test') return value
  return 'agt_test'
}

function isSchemaCompatibilityError(error: unknown): boolean {
  const maybe = error as { code?: string; message?: string } | null
  return (
    maybe?.code === '42P01' ||
    maybe?.code === '42703' ||
    maybe?.code === 'PGRST204' ||
    maybe?.code === 'PGRST205' ||
    /does not exist|schema cache|column/i.test(maybe?.message ?? '')
  )
}

type GateInput = {
  companyId: string
  actorRole: string
  messageFamily: string
  environmentType?: string | null
  testSuite?: string
  setupPackage?: string | null
}

type Configuration = {
  id: string
  actor_role: string
  message_family: string
  test_suite: string
  setup_package: string
  actor_profile_id: string | null
  route_profile_id: string | null
  configuration_snapshot_id: string | null
}

// Mirror canonical_bind_test_run_active_configuration. The trigger checks again at insert.
async function activeConfigurationIssue(input: GateInput, role: string): Promise<string | null> {
  const { companyId, messageFamily, testSuite = messageFamily, setupPackage } = input
  const rows = await readAllRows<Configuration>((from, to) => tenantSelect(companyId, 'ediel_active_test_configurations',
    'id,actor_role,message_family,test_suite,setup_package,actor_profile_id,route_profile_id,configuration_snapshot_id')
    .eq('environment', 'test').eq('status', 'active').eq('environment_type', 'agt_test')
    .order('id').range(from, to))
  const matches = rows.filter(row => row.actor_role.toLowerCase() === role.toLowerCase()
    && row.message_family.toUpperCase() === messageFamily.toUpperCase()
    && row.test_suite.toUpperCase() === testSuite.toUpperCase()
    && (!setupPackage?.trim() || setupPackage.toUpperCase() === testSuite.toUpperCase() || row.setup_package === setupPackage))
  if (!matches.length) return 'Aktiv testinställning saknas för testfallet. Spara testinställningarna och försök igen.'
  if (matches.length > 1) return 'Flera testinställningar passar testfallet. Behåll en och försök igen.'
  const config = matches[0]
  if (!config.actor_profile_id || !config.route_profile_id) return 'Testinställningen saknar koppling till aktör eller sändväg.'
  if (!config.configuration_snapshot_id) return 'Testinställningen saknar sparat underlag.'
  const [snapshot, actor, route] = await Promise.all([
    tenantSelect(companyId, 'ediel_configuration_snapshots', 'id').eq('id', config.configuration_snapshot_id).maybeSingle(),
    tenantSelect(companyId, 'ediel_actor_settings', 'environment,is_active,actor_ediel_id,ediel_id').eq('id', config.actor_profile_id).maybeSingle(),
    tenantSelect(companyId, 'ediel_route_profiles', 'environment,is_active,is_enabled,sender_ediel_id,own_ediel_id').eq('id', config.route_profile_id).maybeSingle(),
  ])
  for (const result of [snapshot, actor, route]) if (result.error) throw result.error
  if (!snapshot.data) return 'Testinställningen saknar sparat underlag.'
  const a = actor.data as Record<string, unknown> | null
  const r = route.data as Record<string, unknown> | null
  if (!a || String(a.environment).toLowerCase() !== 'test' || a.is_active !== true) return 'Välj en aktiv aktör i testmiljön.'
  if (!r || String(r.environment).toLowerCase() !== 'test' || r.is_active === false || r.is_enabled === false) {
    return 'Välj en aktiv sändväg i testmiljön.'
  }
  if (String(r.sender_ediel_id ?? r.own_ediel_id ?? '').toUpperCase() !== String(a.actor_ediel_id ?? a.ediel_id ?? '').toUpperCase()) {
    return 'Sändvägens avsändare stämmer inte med testaktören.'
  }
  return null
}

export async function evaluateEdielEnvironmentGate(input: GateInput): Promise<EdielEnvironmentGateResult> {
  const environmentType = normalizeEnvironmentType(input.environmentType)
  const blockingIssues: string[] = []
  const warnings: string[] = []

  if (environmentType === 'agt_test') {
    const { data: readiness, error: readinessError } = await supabaseService
      .from('ediel_agt_readiness')
      .select('*')
      .eq('company_id', input.companyId)
      .eq('actor_role', input.actorRole)
      .eq('message_family', input.messageFamily)
      .maybeSingle()

    if (readinessError && !isSchemaCompatibilityError(readinessError)) throw readinessError

    if (!readiness) {
      blockingIssues.push('AGT-readiness saknas för valt bolag, roll och message family.')
    } else {
      // NY.68: Under test hävs bara av ett nytt aktörstest. Omtestet får därför inte hindra att testet startar.
      if (readiness.needs_retest === true) warnings.push(`Under test: ${readiness.retest_reason ?? 'uppgifterna har ändrats.'} Kör aktörstestet och registrera det nya beviset.`)
      if (readiness.test_resource_confirmed !== true) blockingIssues.push('Testresurs är inte bekräftad.')
      if (readiness.ediel_portal_login_confirmed !== true) blockingIssues.push('Edielportalen-login är inte bekräftad.')
      if (readiness.application_system_selected !== true) blockingIssues.push('Application system är inte valt.')
      if (readiness.edi_system_selected !== true) blockingIssues.push('EDI system är inte valt.')
      if (['blocked', 'not_ready'].includes(String(readiness.readiness_status ?? 'not_ready'))) {
        blockingIssues.push(readiness.readiness_status === 'blocked' ? 'Förberedelserna för aktörstestet är stoppade.' : 'Förberedelserna för aktörstestet är inte klara.')
      }
    }

    // The configuration trigger stores canonical actor roles independently
    // of the test suite's role_code. Both must identify the requested role.
    const storedRole = input.actorRole === 'esco' ? 'energy_service_company'
      : input.actorRole === 'electricity_supplier' ? 'supplier' : input.actorRole
    const { data: tgtRuns, error: tgtError } = await supabaseService
      .from('ediel_test_runs')
      .select('id,status')
      .eq('company_id', input.companyId)
      .eq('environment_type', 'tgt_test')
      .eq('role_code', input.actorRole)
      .eq('actor_role', storedRole)
      .eq('message_family', input.messageFamily)
      // A completed run alone does not establish a successful system test.
      // Filter before limiting so stale runs cannot hide a current result.
      .eq('environment', 'test')
      .eq('status', 'passed')
      .eq('is_stale', false)
      .not('completed_at', 'is', null)
      .is('failure_reason', null)
      .limit(1)

    if (tgtError && !isSchemaCompatibilityError(tgtError)) throw tgtError
    if (tgtError || !Array.isArray(tgtRuns) || tgtRuns.length === 0) {
      blockingIssues.push('TGT/systemkombination måste vara godkänd innan AGT kan starta.')
    }
    if (!blockingIssues.length) {
      const issue = await activeConfigurationIssue(input, storedRole)
      if (issue) blockingIssues.push(issue)
    }
  }

  if (environmentType === 'production') {
    const readiness = await getCompanyProductionReadiness(input.companyId)
    if (readiness.blockingIssues.length > 0) {
      blockingIssues.push(...readiness.blockingIssues.map((issue) => issue.message))
    }
    if (readiness.warnings.length > 0) {
      warnings.push(...readiness.warnings.map((issue) => issue.message))
    }
  }

  return {
    ok: blockingIssues.length === 0,
    environmentType,
    blockingIssues,
    warnings,
  }
}

export async function assertEdielEnvironmentGate(input: GateInput): Promise<EdielEnvironmentGateResult> {
  const result = await evaluateEdielEnvironmentGate(input)
  if (!result.ok) {
    throw new Error(result.blockingIssues.join(' '))
  }
  return result
}
