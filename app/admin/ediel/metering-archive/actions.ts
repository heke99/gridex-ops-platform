'use server'

import { isUuid } from '@/lib/validation/uuid'
import { archiveContext } from './accessContext'
import { archiveList, archiveRead, denied, unavailable } from './archiveReads'

export async function listArchiveAction(companyId:string, userId:string, after:string|null) {
  try {
    const access = await archiveContext()
    if (!access?.canRead || access.companyId !== companyId || access.userId !== userId) return denied
    if (after !== null && !isUuid(after)) return unavailable()
    return await archiveList(access.companyId,after)
  } catch { return unavailable() }
}

export async function readArchiveAction(form:FormData) {
  try {
    const access = await archiveContext()
    if (!access?.canRead || access.companyId !== form.get('companyId') || access.userId !== form.get('userId')) return denied
    return await archiveRead(access.companyId,form)
  } catch { return unavailable() }
}
