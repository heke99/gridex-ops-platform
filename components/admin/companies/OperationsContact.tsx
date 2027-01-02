import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { OperationsContactForm } from './OperationsContactForm'

export async function OperationsContact({ companyId }: { companyId: string }) {
  const { userId } = await requirePlatformAdminAccess()
  // Databasen prövar global superadmin även när rollen bara finns i admin_users.
  const { data, error } = await supabaseService.rpc('gridex_admin_operations_contacts_v1', {
    p_company_id: companyId, p_actor_user_id: userId,
  })
  if (error?.message === 'operations_contact_super_admin_required' || error?.message === 'operations_contact_company_unavailable') return null
  if (error || !Array.isArray(data?.contacts)) return <p role="alert">Driftkontakterna kunde inte hämtas.</p>
  return <section id="driftkontakt" className="space-y-3 rounded-xl border border-slate-300 bg-white p-4">
    <h2 className="font-bold">Driftkontakt</h2>
    <p>Kontakten gäller bolagets larm i både test och produktion. Valet ger inga nya behörigheter.</p>
    {data.differentInTest && <p role="alert">Test och produktion har olika kontakter. Här visas produktionens kontakt.</p>}
    {data.contacts.length === 0 ? <p>Bolaget saknar aktiva användare med e-postadress.</p>
      : <OperationsContactForm key={companyId} companyId={companyId} contacts={data.contacts} selected={data.selected} />}
  </section>
}
