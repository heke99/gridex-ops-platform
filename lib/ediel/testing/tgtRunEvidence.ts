import { supabaseService } from '@/lib/supabase/service'
import type { EdielTgtRunEvaluation } from './tgtRegistry.part-1'
import { isSimulatedTgtMessage } from './tgtRegistry.part-4'

export type TgtEvidenceOutcome = { recorded: boolean; reason: string | null }

/**
 * A complete exchange becomes the run's machine evidence. The database checks
 * every step again and decides; this only asks when our own view is complete.
 * Simulated replies are for practice and never count.
 */
export async function recordTgtRunEvidence(evaluation: EdielTgtRunEvaluation, actorUserId: string): Promise<TgtEvidenceOutcome> {
  const { testRun: run, matches } = evaluation
  if (evaluation.computedStatus !== 'passed' || evaluation.definitionChanged || !run.company_id) return { recorded: false, reason: null }
  if (run.status === 'passed') return { recorded: true, reason: null }
  if (run.status !== 'running' && run.status !== 'draft') return { recorded: false, reason: null }
  const messages = matches.flatMap(match => match.message ? [match.message] : [])
  if (messages.some(isSimulatedTgtMessage)) {
    return { recorded: false, reason: 'Provet är övat med simulerade portalsvar. Det räknas inte som godkänt.' }
  }
  const code = run.test_case_code.trim().toUpperCase()
  const { error } = await supabaseService.rpc('canonical_record_actor_test_evidence', { p_command: {
    company_id: run.company_id, test_run_id: run.id, test_case_code: code, actor_user_id: actorUserId,
    idempotency_key: `machine-evidence:${run.id}:${code}:${messages.map(message => message.id).sort().join(',')}`,
  } })
  if (!error) return { recorded: true, reason: null }
  console.error('Ediel test evidence was refused', { testRunId: run.id, code: error.code, message: error.message })
  return { recorded: false, reason: refusalText(error.message) }
}

function refusalText(message: string | undefined): string {
  if (/permission_denied/.test(message ?? '')) return 'Du saknar behörighet att spara testresultat.'
  if (/configuration|snapshot|stale/.test(message ?? '')) return 'Testinställningarna har ändrats sedan provet startades. Starta ett nytt prov.'
  if (/transport_acceptance/.test(message ?? '')) return 'Ett meddelande saknar mottagarens kvitto på sändningen.'
  return 'Databasens kontroll godtog inte underlaget. Granska provets meddelanden.'
}
