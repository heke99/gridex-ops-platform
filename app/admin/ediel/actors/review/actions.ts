'use server'

import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { approveReviewedFile, archiveReview, maxReviewBytes } from '@/lib/actor-registry/registryReviewArchive'

const path = '/admin/ediel/actors/review'

export async function previewActorFile(form:FormData) {
  const {userId,roles} = await requirePlatformAdminActionAccess()
  if (!roles.some(isPlatformSuperAdminRole)) redirect('/admin/ediel/actors')
  const [file,...more] = form.getAll('source')
  if (more.length || !(file instanceof File) || !file.name.toLowerCase().endsWith('.xml') ||
      !file.size || file.size > maxReviewBytes) redirect(path+'?error=file')
  let id:string
  try {
    id = await archiveReview(userId,Buffer.from(await file.arrayBuffer()))
  } catch {
    // No original bytes, database details or contacts in the URL or logs.
    redirect(path+'?error=archive')
  }
  redirect(path+'?preview='+encodeURIComponent(id))
}

export async function approveActorFile(form:FormData) {
  const {userId,roles}=await requirePlatformAdminActionAccess()
  if (!roles.some(isPlatformSuperAdminRole)) redirect('/admin/ediel/actors')
  let id:string
  try {
    const fields=['previewId','sourceSha256','snapshotSha256','planSha256']
    const input=Object.fromEntries(fields.map(key=>{
      const values=form.getAll(key)
      if (values.length!==1 || typeof values[0]!=='string') throw Error('registry_decision_field')
      return [key,values[0]]
    }))
    id=(await approveReviewedFile(userId,input)).previewId
  } catch {
    redirect(path+'?error=decision')
  }
  redirect(path+'?preview='+encodeURIComponent(id))
}
