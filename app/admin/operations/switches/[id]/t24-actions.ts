'use server'
// r443: J01, T24
// J01 (R44.3 rad 119): registrering av ett tekniskt steg 1.13–1.19 i bolagets eget byte.
// Systemet kan inte observera stegen i sitt eget flöde (VD01-113: det exakta 1.13-ankaret
// är öppet; Z03-EU-MAPPING-SCOPE: ingen svensk stegmappning deklareras; Z04L-bevakning och
// KQ7 ersätter inget steg). Därför anges tiden manuellt med referens och källa. Behörighet
// switching.write, bolaget prövas mot användaren och varje steg ger en revisionsrad.
import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { ensureSwitchT24Process, recordSwitchT24Step, T24_STEPS } from '@/lib/ediel/operations/switchT24Evidence'

const ORIGINAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/
const text = (form: FormData, key: string, max: number) => {
  const value = form.get(key)
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (!trimmed || trimmed.length > max) throw new Error(`${key} saknas eller är för lång.`)
  return trimmed
}

export async function recordSwitchT24StepAction(form: FormData): Promise<void> {
  const guard = await requireAdminActionAccess(['switching.write'])
  const companyId = await assertCompanyAccessForGuard(text(form, 'company_id', 64), guard)
  const switchRequestId = text(form, 'switch_request_id', 64)
  const step = Number(text(form, 'step', 2))
  if (!(T24_STEPS as readonly number[]).includes(step)) throw new Error('Välj ett steg mellan 1.13 och 1.19.')
  const occurredAt = text(form, 'occurred_at', 40)
  // Tiden sparas exakt som den anges i källan, med offset. Den räknas aldrig om.
  if (!ORIGINAL_TIME.test(occurredAt) || Number.isNaN(Date.parse(occurredAt))) {
    throw new Error('Ange tiden som i källan, till exempel 2027-01-12T09:15:00.123456+01:00.')
  }
  const processId = await ensureSwitchT24Process(companyId, switchRequestId, guard.userId)
  if (!processId) throw new Error('Bytet har inget eget utskickat Z03L eller Z03LK i bolaget.')
  await recordSwitchT24Step({ companyId, processId, step, occurredAt, reference: text(form, 'reference', 128),
    source: text(form, 'source', 300), actorUserId: guard.userId })
  revalidatePath(`/admin/operations/switches/${switchRequestId}`)
}
