'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { internalJobNames, runInternalJob, type InternalJob } from '@/lib/analytics/internalJobs'
import { strictIsoDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

type RestartResult = { ok: boolean, message: string }

export async function restartInternalJob(companyId: string, _previous: RestartResult | null, form: FormData): Promise<RestartResult> {
  const { userId } = await requirePlatformAdminActionAccess()
  const job = String(form.get('job') ?? '')
  const reason = String(form.get('reason') ?? '').trim()
  if (!isUuid(companyId) || !Object.hasOwn(internalJobNames,job) || !reason || reason.length > 500) {
    return { ok:false, message:'Välj bolag och jobb. Ange ett skäl på högst 500 tecken.' }
  }
  let period: string
  try { period = strictIsoDate(form.get('period')) } catch {
    return { ok:false, message:'Välj en giltig period.' }
  }
  try {
    // Databasen prövar global superadmin och perioden under lås innan den lämnar ut körningen.
    const result = await runInternalJob(companyId,job as InternalJob,{ mode:'manual',actorUserId:userId,period,reason })
    if (!('periods' in result)) return { ok:false, message:adminProblem('GX-SYSTEM-HEALTH-D163', 'Jobbet körs redan. Försök igen senare.', 'verify') }
  } catch (error) {
    const code = (error as { code?: string })?.code
    if (code === '42501') return { ok:false, message:'Bara en superadministratör kan starta om en period.' }
    if (code === '22023' || code === '55000') return { ok:false, message:'Perioden eller bolaget kan inte längre väljas.' }
    return { ok:false, message:'Körningen kunde inte bekräftas. Kontrollera status innan du försöker igen.' }
  }
  revalidatePath('/admin/system-health')
  return { ok:true, message:'Körningen för ' + period + ' är klar.' }
}
