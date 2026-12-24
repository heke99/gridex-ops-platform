// NY.68, R5.18: ärenden medan bolagets aktörstest inte är godkänt.
// Databasen avgör vad som hålls, vilken frist som gäller och när ett ärende är klart (20270102100000).
// Ingenting här sänder eller köar om ett meddelande.
import { supabaseService } from '@/lib/supabase/service'

export const ACTOR_TEST_TASK_TYPE = 'ediel_actor_test_watch'
export type ActorTestSweep = { opened: number; closed: number; failed: number }
export type ActorTestOutcome =
  | { outcome: 'notified_in_writing'; notifiedOn: string; note: string }
  | { outcome: 'not_needed' | 'handled'; note: string }

type WatchRpc = 'ediel_actor_test_watch_sweep_v1' | 'ediel_record_held_message_v1' | 'ediel_close_actor_test_case_v1'
async function rpc(name: WatchRpc, args: Record<string, unknown> = {}): Promise<unknown> {
  const call = supabaseService.rpc.bind(supabaseService) as unknown as
    (name: WatchRpc, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>
  const { data, error } = await call(name, args)
  if (error) throw Object.assign(new Error(error.message, { cause: error }), { code: error.code })
  return data
}

/** Öppnar, uppdaterar och avslutar ärendena. Körs varje minut. En rad som inte kan prövas räknas i failed och prövas igen. */
export async function sweepActorTestWatch(): Promise<ActorTestSweep> {
  const value = await rpc('ediel_actor_test_watch_sweep_v1') as (ActorTestSweep & { error?: string | null }) | null
  if (!value || ![value.opened, value.closed, value.failed].every(Number.isInteger)) throw new Error('actor_test_watch_sweep_invalid')
  if (value.failed > 0) console.error('[ediel-actor-test-watch] rows not checked', { failed: value.failed, reason: value.error })
  return { opened: value.opened, closed: value.closed, failed: value.failed }
}

/** En sändning utanför utkorgen som spärren nekade. Ett fel här får inte dölja nekandet, så det loggas bara. */
export async function recordHeldEdielMessage(input: { companyId: string; messageId: string; refusal: string }): Promise<void> {
  try {
    await rpc('ediel_record_held_message_v1', { p_company_id: input.companyId, p_message_id: input.messageId, p_refusal: input.refusal })
  } catch (error) {
    console.error('[ediel-actor-test-watch] held message without a case', { messageId: input.messageId, reason: error instanceof Error ? error.message : 'unknown' })
  }
}

export const ACTOR_TEST_CASE_SAVED = 'saved'
export const ACTOR_TEST_CASE_MESSAGES: Readonly<Record<string, string>> = {
  [ACTOR_TEST_CASE_SAVED]: 'Ärendet är avslutat.',
  actor_test_case_forbidden: 'Du saknar behörighet att avsluta ärendet i det här bolaget.',
  actor_test_case_not_open: 'Ärendet finns inte eller är redan avslutat.',
  actor_test_case_closes_by_itself: 'Ärendet avslutas av sig självt när aktörstestet är godkänt.',
  actor_test_case_input_invalid: 'Fyll i vad som gjordes, 3–500 tecken. En skriftlig anmälan behöver också ett datum som inte ligger i framtiden.',
  actor_test_case_still_queued: 'Meddelandet ligger fortfarande i kö eller har osäker leverans och kan bli sänt. Vänta tills det är stoppat i utkorgen.',
}

/** Returnerar en kod i ACTOR_TEST_CASE_MESSAGES. Databasen prövar behörighet, bolag och uppgifter. Andra fel kastas. */
export async function closeActorTestCase(input: { companyId: string; actorUserId: string; taskId: string; outcome: ActorTestOutcome }): Promise<string> {
  try {
    await rpc('ediel_close_actor_test_case_v1', { p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_task_id: input.taskId, p_outcome: input.outcome })
    return ACTOR_TEST_CASE_SAVED
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    if (Object.hasOwn(ACTOR_TEST_CASE_MESSAGES, code)) return code
    throw error
  }
}
