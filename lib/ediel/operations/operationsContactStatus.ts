import { tenantDb } from '@/lib/supabase/tenantDb'

/** Bolagets driftkontakt i produktion. null betyder att ingen är vald. Databasen kräver en superadmin. */
export async function readOperationsContact(companyId: string, actorUserId: string): Promise<string | null> {
  const { data, error } = await tenantDb(companyId).unscoped().rpc('gridex_admin_operations_contacts_v1', { p_company_id: companyId, p_actor_user_id: actorUserId })
  const view = data as { selected?: string | null; contacts?: { id: string; email: string }[] } | null
  if (error || !Array.isArray(view?.contacts)) throw new Error('operations_contact_unavailable')
  return view.contacts.find(contact => contact.id === view.selected)?.email ?? null
}
