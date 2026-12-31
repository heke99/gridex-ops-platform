// Local scope comparison for the private reader. No database or action exposed.
import 'server-only'
import { cookies } from 'next/headers'
import { ADMIN_SELECTED_COMPANY_COOKIE } from '@/lib/admin/navigationPreferences'
import {
  requirePlatformAdminAccess, requirePlatformAdminActionAccess, requireCompanyScopedActionAccess,
} from '@/lib/admin/guards'

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
type Scope = Readonly<{
  page: string
  savedSelection: string
  contractCompany: string
  statusCompany: string
  actor: string
}>

// All scope fields are trusted server-side facts. None comes from FormData.
// A successful comparison is only a prerequisite for the SQL checks.
export async function selectionMatches(phase:'read'|'click', scope: Scope) {
  if (phase!=='read' && phase!=='click') return false
  const selected=(await cookies()).get(ADMIN_SELECTED_COMPANY_COOKIE)?.value?.trim()
  if(!selected || !uuid.test(selected) || !uuid.test(scope.actor) ||
     selected!==scope.page || selected!==scope.savedSelection ||
     selected!==scope.contractCompany || selected!==scope.statusCompany) return false
  const gate=phase==='read' ? await requirePlatformAdminAccess() : await requirePlatformAdminActionAccess()
  if(gate.userId!==scope.actor || gate.companyId!==selected || gate.isPlatformAdmin!==true) return false
  if(phase==='click'){
    const scoped=await requireCompanyScopedActionAccess(selected,{allOf:['switching.read','switching.write']})
    if(scoped.companyId!==selected || scoped.userId!==gate.userId || scoped.isPlatformAdmin!==true) return false
  }
  return true
}
