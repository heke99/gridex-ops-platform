'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { canOpenCustomerDetail } from '@/lib/admin/accessModel'
import { isPlatformAdminContext, requireAdminActionAccess } from '@/lib/admin/guards'
import { answeredElsewhere, checkAnswerAgain, readAnswerView, searchAnswerPoints, sendAnswer, type AnswerInput, type AnswerOutcome, type SearchHit } from '@/lib/ediel/answers/gridOwnerAnswer'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { isUuid } from '@/lib/validation/uuid'

const failedAnswer = (): AnswerOutcome => ({ ok:false, message:adminProblem('GX-ANSWER-VERIFY','Kontrollera om svaret redan skickats.', 'verify') })

/** Inloggad personal. Vem som får svara avgörs i databasen, för just uppgiftens bolag. */
async function run(taskId: string, work: (client: Awaited<ReturnType<typeof createSupabaseServerClient>>) => Promise<AnswerOutcome>): Promise<AnswerOutcome> {
  await requireAdminActionAccess()
  if (!isUuid(taskId)) return failedAnswer()
  try { return await work(await createSupabaseServerClient()) } catch { return failedAnswer() } finally {
    revalidatePath('/admin/operations/tasks')
  }
}

export async function sendAnswerAction(taskId: string, choices: AnswerInput[]): Promise<AnswerOutcome> {
  if (!Array.isArray(choices) || choices.length > 999 || choices.some(item => !item || !Number.isInteger(item.line) || (item.switchId !== undefined && !isUuid(item.switchId)))) return failedAnswer()
  return run(taskId, client => sendAnswer(client, taskId, choices.map(({ line, choice, reason, switchId }) => ({ line, choice, reason, switchId }))))
}
export async function checkAgainAction(taskId: string): Promise<AnswerOutcome> { return run(taskId, client => checkAnswerAgain(client, taskId)) }
export async function answeredElsewhereAction(taskId: string, note: string): Promise<AnswerOutcome> { return run(taskId, client => answeredElsewhere(client, taskId, String(note))) }

export async function searchAnswerAction(taskId: string, query: string): Promise<{ hits: SearchHit[]; message: string; more?: boolean }> {
  const admin = await requireAdminActionAccess()
  if (!isUuid(taskId) || typeof query !== 'string' || query.trim().length < 2) return { hits: [], message: 'Skriv minst två tecken.' }
  try {
    const client = await createSupabaseServerClient(), view = await readAnswerView(client, taskId), isPlatformAdmin = isPlatformAdminContext(admin)
    if (!view) return { hits: [], message: 'Du får inte se det här meddelandet. Kontrollera att du har valt rätt bolag.' }
    const { hits, more } = await searchAnswerPoints(client, view, { isPlatformAdmin, canReadCustomer: isPlatformAdmin || canOpenCustomerDetail(admin.permissions) }, query.slice(0, 120))
    if (!hits.length) return { hits, message: isPlatformAdmin ? 'Ingen träff i något bolag. Kontrollera uppgifterna och sök igen.' : 'Ingen träff hos er. Kontrollera uppgifterna och sök igen.' }
    return { hits, more, message: more ? 'Fler träffar finns. Skriv mer för att hitta rätt.' : `${hits.length === 1 ? 'En träff' : `${hits.length} träffar`}.` }
  } catch { return { hits: [], message: adminProblem('GX-OPERATIONS-D145', 'Sökningen kunde inte göras. Försök igen.') } }
}
