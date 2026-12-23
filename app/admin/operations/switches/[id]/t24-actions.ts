'use server'
// r443: J01, T24
// J01 (R44.3 rad 119): registrering av ett tekniskt steg 1.13–1.19 i bolagets eget byte.
// Systemet hämtar själv de tider det kan se i bytets meddelanden (switchT24Watch). Övriga steg
// görs hos nätföretaget och anges med referens och källa. En registrerad tid kompletterar och
// ersätter aldrig en tid som systemet har sett. Behörighet switching.write, bolaget prövas mot
// användaren och varje steg ger en revisionsrad.
import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { ensureSwitchT24Process, recordSwitchT24Step, SWITCH_T24_ORIGINAL_CHANGED, T24_STEPS } from '@/lib/ediel/operations/switchT24Evidence'
import { switchT24TimeValid } from '@/lib/ediel/operations/switchT24Text'
import { reviewSwitchT24 } from '@/lib/ediel/operations/switchT24Watch'
import { isUuid } from '@/lib/validation/uuid'

const ORIGINAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/
const text = (form: FormData, key: string, max: number) => {
  const value = form.get(key)
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (!trimmed || trimmed.length > max) throw new Error(`${key} saknas eller är för lång.`)
  return trimmed
}

/** Bytets process för det Z03 som formuläret visade. Ett nytt Z03 sedan dess ger ett fel och ingen registrering. */
async function processOf(companyId: string, switchRequestId: string, originalMessageId: string, userId: string): Promise<string> {
  const processId = await ensureSwitchT24Process(companyId, switchRequestId, originalMessageId, userId).catch((cause: unknown) => {
    if (cause instanceof Error && cause.message === SWITCH_T24_ORIGINAL_CHANGED) {
      throw new Error('Bytet har fått en ny begäran sedan sidan öppnades. Ladda om sidan och kontrollera vilken begäran tiden gäller.')
    }
    throw cause
  })
  if (!processId) throw new Error('Bytet har inget eget utskickat Z03L eller Z03LK i bolaget.')
  return processId
}

const ALREADY = 'Uppgiften är redan registrerad eller rättad. Ladda om sidan och använd rättelsen.'
async function saveStep(input: Parameters<typeof recordSwitchT24Step>[0], switchRequestId: string, userId: string): Promise<void> {
  await recordSwitchT24Step(input).catch((cause: unknown) => {
    const code = (cause as { code?: string } | null)?.code
    if (code === '23505') throw new Error(ALREADY)
    if (code === '23503') throw new Error('Den rättade uppgiften hör inte till bytets begäran.')
    throw cause
  })
  // Steget är sparat. Går prövningen inte att spara nu gör bevakningen om den, och sidan räknar alltid själv.
  await reviewSwitchT24(input.companyId, switchRequestId, userId).catch((cause: unknown) => {
    console.warn('[switch-t24] Prövningen kunde inte sparas efter registreringen', switchRequestId, cause instanceof Error ? cause.message : (cause as { code?: string } | null)?.code)
  })
  revalidatePath(`/admin/operations/switches/${switchRequestId}`)
}

const readTime = (occurredAt: string) => {
  // Tiden sparas exakt som den anges i källan, med offset. Den räknas aldrig om.
  if (!ORIGINAL_TIME.test(occurredAt) || !switchT24TimeValid(occurredAt)) {
    throw new Error('Ange tiden som i källan, till exempel 2027-01-12T09:15:00.123456+01:00.')
  }
  return occurredAt
}

export async function recordSwitchT24StepAction(form: FormData): Promise<void> {
  const guard = await requireAdminActionAccess(['switching.write'])
  const companyId = await assertCompanyAccessForGuard(text(form, 'company_id', 64), guard)
  const switchRequestId = text(form, 'switch_request_id', 64)
  const step = Number(text(form, 'step', 2))
  if (!(T24_STEPS as readonly number[]).includes(step)) throw new Error('Välj ett steg mellan 1.13 och 1.19.')
  const occurredAt = readTime(text(form, 'occurred_at', 40))
  const processId = await processOf(companyId, switchRequestId, text(form, 'original_message_id', 64), guard.userId)
  await saveStep({ companyId, processId, step, occurredAt, reference: text(form, 'reference', 128),
    source: text(form, 'source', 300), actorUserId: guard.userId }, switchRequestId, guard.userId)
}

/** Rättar en registrerad tid med en ny rad. Den gamla står kvar. Utan tid utgår uppgiften. */
export async function correctSwitchT24StepAction(form: FormData): Promise<void> {
  const guard = await requireAdminActionAccess(['switching.write'])
  const companyId = await assertCompanyAccessForGuard(text(form, 'company_id', 64), guard)
  const switchRequestId = text(form, 'switch_request_id', 64)
  const [stepText, stepId, ...rest] = text(form, 'corrects', 64).split(':')
  if (!(T24_STEPS as readonly number[]).includes(Number(stepText)) || !isUuid(stepId) || rest.length) throw new Error('Välj vilken uppgift som ska rättas.')
  const reason = text(form, 'reason', 300)
  if (reason.length < 3) throw new Error('Skriv varför uppgiften rättas.')
  const time = form.get('occurred_at')
  const occurredAt = typeof time === 'string' && time.trim() ? readTime(text(form, 'occurred_at', 40)) : null
  const processId = await processOf(companyId, switchRequestId, text(form, 'original_message_id', 64), guard.userId)
  await saveStep({ companyId, processId, step: Number(stepText), occurredAt, reference: text(form, 'reference', 128), source: text(form, 'source', 300),
    actorUserId: guard.userId, corrects: { stepId, reason } }, switchRequestId, guard.userId)
}
