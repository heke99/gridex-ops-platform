import 'server-only'

import { redirect } from 'next/navigation'
import { CUSTOMER_REGISTRATION_REQUIREMENT } from '@/lib/admin/accessModel'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { listOperationalCompaniesForUser } from '@/lib/tenant/scope'
import { supabaseService } from '@/lib/supabase/service'

// Enable only after the workspace, its staff and its offers have been verified.
// Never accept the pair from a browser or infer it from a name or an org number.
export function manualIntakeRoute() {
  const source = process.env.GRIDEX_MANUAL_INTAKE_SOURCE_COMPANY_ID?.trim().toLowerCase()
  const target = process.env.GRIDEX_MANUAL_INTAKE_WORKSPACE_ID?.trim().toLowerCase()
  if (!source && !target) return null
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
  if (!source || !target || source === target || !uuid.test(source) || !uuid.test(target)) {
    throw new Error('Kontrollera bolagsinställningen för manuell registrering och import.')
  }
  return { source, target }
}

export async function intakeDestination(
  route: NonNullable<ReturnType<typeof manualIntakeRoute>>,
  companyId: string | null,
  userId: string,
) {
  if (companyId !== route.source && companyId !== route.target) return { kind: 'ordinary' } as const
  const blocked = { kind: 'blocked' } as const
  const { data, error } = await supabaseService.from('companies')
    .select('id,name,legal_company_id,status,is_active,is_paused')
    .in('id', [route.source, route.target])
  if (error || data?.length !== 2 || data.some(c => c.status !== 'active' || !c.is_active || c.is_paused)) return blocked
  const target = data.find(c => c.id === route.target && c.legal_company_id === route.source)
  if (!target || !data.some(c => c.id === route.source && c.legal_company_id === null)) return blocked
  if (companyId === route.target) return { kind: 'selected', name: target.name } as const
  const memberships = await listOperationalCompaniesForUser(userId)
  if (!memberships.some(m => m.companyId === route.target && m.companyStatus === 'active')) return blocked
  return { kind: 'switch', name: target.name, id: route.target } as const
}

// Existing review rows stay in their original import batch. Only guard new
// submissions, including stale forms opened before the switch.
export async function guardNewManualIntake(mode: 'manual' | 'bulk', form: FormData) {
  const route = manualIntakeRoute()
  if (!route) return
  const actor = await requireAdminActionAccess(mode === 'manual' ? CUSTOMER_REGISTRATION_REQUIREMENT : { allOf: ['customers.write'] })
  const { companyId } = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  // The form is only a comparison, never a source of authority.
  const rendered = form.getAll('intake_rendered_company_id')
  if (!companyId || rendered.length !== 1 || rendered[0] !== companyId) {
    redirect(`/admin/customers/intake?mode=${mode}&select_workspace=1`)
  }
  const destination = await intakeDestination(route, companyId, actor.userId)
  if (destination.kind === 'switch' || destination.kind === 'blocked') {
    redirect(`/admin/customers/intake?mode=${mode}&select_workspace=1`)
  }
}
