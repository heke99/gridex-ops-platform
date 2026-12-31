// R44.3 rad 149 och 298 (D43.5, R21): S-lägets bevakning i den befintliga Ediel-cron
// (app/api/cron/ediel/drift-alarms). Per bolag och miljö med gällande P27-aktiveringsbevis:
// 1. gridex_ediel_smode_release_holds_v1 – släpper Z13S-poster vars 21-dagarsspärr har löpt ut
//    (prövas på nytt under låset per motpart och kund; ingen sändning sker här),
// 2. gridex_ediel_smode_overdue_end_monitors_v1 – egna Z18S-avslut vars F327 passerats utan
//    Z15S-svar (uteblivet svar).
// Därefter, per miljö: gridex_energy_sharing_watch_tasks_v1 – en uppgift till bolaget när svar uteblir och när en
// delning från före april aldrig hann begäras. Den gäller också bolag som inte har öppnat energidelning.
// Före 2027-04-01 00:00 Europe/Stockholm körs ingenting. Databasen prövar på nytt datumgräns,
// aktiveringsbevis och automationsaktörens behörighet för varje bolag; ett avslag redovisas.
import { sModeEffectiveAt, type SModeRpc } from './sMode'

export type SModeWatchEnvironment = 'test' | 'production'
export type SModeWatchTarget = { companyId: string, environment: SModeWatchEnvironment }
export type SModeOverdueEnd = { relationId: string, permissionRef: string, endTime: string, endQueueKey: string }
export type SModeWatchRun = SModeWatchTarget & (
  | { ok: true, released: number, overdue: readonly SModeOverdueEnd[] }
  | { ok: false, error: string })

export type SModeEndWatchDeps = {
  rpc: SModeRpc
  now: () => Date
  /** Automationsaktören; saknas den körs ingenting. */
  actorUserId: () => string | null
  /** Bolag och miljöer med ett ej återkallat P27-bevis (databasen avgör om det gäller i dag). */
  listTargets: (environments: readonly SModeWatchEnvironment[]) => Promise<readonly SModeWatchTarget[]>
}

export async function runSModeEndWatch(deps: SModeEndWatchDeps, environments: readonly SModeWatchEnvironment[]) {
  if (!sModeEffectiveAt(deps.now())) return { skipped: 'before_effective_date' as const, runs: [] as SModeWatchRun[] }
  const actor = deps.actorUserId()
  if (!actor) return { skipped: 'automation_actor_missing' as const, runs: [] as SModeWatchRun[] }
  const seen = new Set<string>()
  const runs: SModeWatchRun[] = []
  for (const target of await deps.listTargets(environments)) {
    const key = `${target.companyId}|${target.environment}`
    if (!environments.includes(target.environment) || seen.has(key)) continue
    seen.add(key)
    const args = { p_company_id: target.companyId, p_actor_user_id: actor, p_environment: target.environment }
    try {
      const released = await deps.rpc('gridex_ediel_smode_release_holds_v1', args)
      if (released.error) throw new Error(released.error.message)
      const overdue = await deps.rpc('gridex_ediel_smode_overdue_end_monitors_v1', args)
      if (overdue.error) throw new Error(overdue.error.message)
      runs.push({ ...target, ok: true, released: Number(released.data ?? 0), overdue: (overdue.data ?? []) as SModeOverdueEnd[] })
    } catch (error) {
      runs.push({ ...target, ok: false, error: error instanceof Error ? error.message : 'ediel_smode_watch_failed' })
    }
  }
  return { skipped: null, runs }
}

export type SharingTaskRun = { environment: SModeWatchEnvironment } & ({ ok: true, created: number, closed: number } | { ok: false, error: string })

/** Uppgifter om uteblivna svar och begäranden som måste göras om. En miljö som misslyckas stoppar inte den andra. */
export async function runSharingWatchTasks(deps: Pick<SModeEndWatchDeps, 'rpc' | 'now'>, environments: readonly SModeWatchEnvironment[]): Promise<SharingTaskRun[]> {
  if (!sModeEffectiveAt(deps.now())) return []
  const runs: SharingTaskRun[] = []
  for (const environment of new Set(environments)) {
    try {
      const { data, error } = await deps.rpc('gridex_energy_sharing_watch_tasks_v1', { p_environment: environment })
      if (error) throw new Error(error.message)
      const counts = data as { created?: number, closed?: number } | null
      runs.push({ environment, ok: true, created: Number(counts?.created ?? 0), closed: Number(counts?.closed ?? 0) })
    } catch (error) {
      runs.push({ environment, ok: false, error: error instanceof Error ? error.message : 'energy_sharing_watch_failed' })
    }
  }
  return runs
}

/** Produktionsberoenden: tjänsteklient och den konfigurerade automationsaktören. */
export async function defaultSModeEndWatchDeps(): Promise<SModeEndWatchDeps> {
  const [{ supabaseService }, { configuredEdielAutomationActorId }, { listActiveCompanies }] = await Promise.all([
    import('@/lib/supabase/service'), import('@/lib/ediel/automationActor'), import('@/lib/tenant/activeCompanies'),
  ])
  return {
    rpc: async (fn, args) => {
      const { data, error } = await supabaseService.rpc(fn, args)
      return { data, error: error ? { message: error.message } : null }
    },
    now: () => new Date(),
    actorUserId: () => { try { return configuredEdielAutomationActorId() } catch { return null } },
    // Svepet utgår från gällande bevis, inte från en begränsad bolagslista. Bara bolag i samma
    // förteckning som övriga svep i cron (listActiveCompanies) tas med; databasen prövar varje bolag igen.
    listTargets: async environments => {
      const active = new Set((await listActiveCompanies()).map(company => company.id))
      const targets: SModeWatchTarget[] = []
      let after: string | null = null
      for (;;) {
        // service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: svepet läser gällande bevis för alla bolag och prövar sedan varje bolag för sig.
        let query = supabaseService.from('ediel_energy_sharing_s_activations')
          .select('id, company_id, environment').is('revoked_at', null).eq('edition', 'P27')
          .in('environment', [...environments])
        if (after !== null) query = query.gt('id', after)
        const { data, error } = await query.order('id', { ascending: true }).limit(1000)
        if (error) throw new Error(error.message)
        if (!data || data.length === 0) return targets
        const last = String(data[data.length - 1].id)
        if (after !== null && last <= after) throw new Error('ediel_smode_watch_page_not_advancing')
        for (const row of data) {
          if (active.has(String(row.company_id))) targets.push({ companyId: String(row.company_id), environment: row.environment as SModeWatchEnvironment })
        }
        after = last
      }
    },
  }
}

/** Cron-ingången: före ikraftträdandet byggs inga beroenden och ingen databas läses. */
export async function runDefaultSModeEndWatch(environments: readonly SModeWatchEnvironment[], now: Date = new Date()) {
  if (!sModeEffectiveAt(now)) return { skipped: 'before_effective_date' as const, runs: [] as SModeWatchRun[] }
  const deps = await defaultSModeEndWatchDeps()
  // Uppgifterna först: ett bolag vars bevakning misslyckas får inte dölja uteblivna svar.
  const tasks = await runSharingWatchTasks({ ...deps, now: () => now }, environments)
  return { ...await runSModeEndWatch(deps, environments), tasks }
}
