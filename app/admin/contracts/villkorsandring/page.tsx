import AdminHeader from '@/components/admin/AdminHeader'
import { requireCompanyScopedAdminAccess } from '@/lib/admin/guards'
import { isUuid } from '@/lib/validation/uuid'
import { registerTermsChangeNoticeAction } from './actions'

export const dynamic = 'force-dynamic'

const input = 'mt-1 block w-full rounded border border-slate-400 p-2'

export default async function VillkorsandringPage({ searchParams }: { searchParams: Promise<{ company?: string; contract?: string; status?: string; message?: string }> }) {
  const params = await searchParams
  const companyId = typeof params.company === 'string' && isUuid(params.company) ? params.company : null
  if (companyId) await requireCompanyScopedAdminAccess(companyId)
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <AdminHeader title="Villkorsändring" subtitle="Registrera det särskilda meddelandet om ändrade villkor. Konsument: minst två månader före ändringen; annan kund: två veckor. Skäl och rätt att säga upp avtalet ska framgå." />
      {params.message && (
        <p role={params.status === 'error' ? 'alert' : 'status'} className={params.status === 'error' ? 'rounded bg-red-50 p-3 text-red-800' : 'rounded bg-emerald-50 p-3 text-emerald-800'}>{params.message}</p>
      )}
      {!companyId ? <p>Öppna sidan från bolaget (?company=&lt;bolagets id&gt;).</p> : (
        <form action={registerTermsChangeNoticeAction} className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="company_id" value={companyId} />
          <label className="text-sm sm:col-span-2">Avtalets id<input required name="contract_id" defaultValue={params.contract ?? ''} className={input} /></label>
          <label className="text-sm">Meddelandet skickat<input required type="date" name="notice_sent_on" className={input} /></label>
          <label className="text-sm">Ändringen gäller från<input required type="date" name="effective_on" className={input} /></label>
          <label className="text-sm sm:col-span-2">Skäl till ändringen<textarea required name="reason" maxLength={1000} className={input} /></label>
          <label className="text-sm">Meddelandets referens<input required name="notice_reference" maxLength={100} className={input} /></label>
          <label className="text-sm">Kanal
            <select name="channel" defaultValue="email" className={input}><option value="email">E-post</option><option value="post">Brev</option><option value="portal">Kundportal</option></select>
          </label>
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="termination_right_stated" value="yes" required className="mt-1" />
            Meddelandet anger kundens rätt att säga upp avtalet.
          </label>
          <div className="sm:col-span-2"><button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Registrera</button></div>
        </form>
      )}
    </main>
  )
}
