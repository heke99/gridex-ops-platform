'use server'

import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { importPlatformActorsAction } from './actions'

// The XML review accepts only the original bytes. Keep the existing TXT/CSV
// parser and its preview, confirmation, audit and field protection intact.
export async function importSupplementaryActorFile(form: FormData) {
  const { roles } = await requirePlatformAdminActionAccess()
  if (!roles.some(isPlatformSuperAdminRole)) throw new Error('Bara superadmin kan importera aktörer.')
  const [file, ...others] = form.getAll('actorImportFile')
  const [format, ...extra] = form.getAll('format')
  if (!(file instanceof File) || !file.size || others.length || extra.length) {
    throw new Error('Välj en enda TXT- eller CSV-fil.')
  }
  const extension = file.name.toLowerCase().match(/\.(txt|csv)$/)?.[1]
  if (!extension || (format !== 'auto' && format !== extension) || /xml/i.test(file.type)) {
    throw new Error('Kontrollera filformatet. Granska XML i aktörsregistret.')
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  if (text.includes('\0') || text.trimStart().startsWith('<')) {
    throw new Error('Ladda upp XML via Granska XML i aktörsregistret.')
  }
  await importPlatformActorsAction(form)
}
