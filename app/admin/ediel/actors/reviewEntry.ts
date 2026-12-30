'use server'

import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import * as registry from './actions'

// Each delegated operation checks its own permission before reading or writing.
export async function verifyImportedGridOwnersAction(_previous: registry.ImportedGridOwnerState, form: FormData) {
  // The old batch may refer to a superseded XML file. Only allow a
  // historical comparison, including for submissions from an older tab.
  const [mode, ...moreModes] = form.getAll('mode')
  const [id, ...moreIds] = form.getAll('uiRunId')
  if (mode !== 'preview' || moreModes.length || typeof id !== 'string' || moreIds.length ||
      form.has('confirmOwners') || form.has('previewDigest')) {
    return { error: 'Äldre importer är bara historik. Granska den nya XML-filen i aktörsregistret.' }
  }
  const preview = new FormData()
  preview.set('mode', 'preview')
  preview.set('uiRunId', id)
  return registry.verifyImportedGridOwnersAction({}, preview)
}
export async function resolvePlatformActorImportIssueAction(form: FormData) {
  return registry.resolvePlatformActorImportIssueAction(form)
}
export async function saveEdielPartyRegistryEntryAction(form: FormData) {
  return registry.saveEdielPartyRegistryEntryAction(form)
}
export async function verifyPlatformActorForCustomerFlowAction(form: FormData) {
  return registry.verifyPlatformActorForCustomerFlowAction(form)
}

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
  await registry.importPlatformActorsAction(form)
}
