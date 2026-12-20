import { requireAdminPageAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { registerBrpLossAction } from './actions'

export const dynamic = 'force-dynamic'

const field = 'mt-1 block w-full rounded border border-slate-400 p-2'
const STATUS: Record<string, string> = { open: 'Öppen', overdue: 'Fristen passerad' }
const stockholm = (iso: string) =>
  new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'long', timeZone: 'Europe/Stockholm' }).format(new Date(iso))

type Loss = { id: string; environment: string; status: string; notified_at: string; restore_due_at: string; source_reference: string;
  metering_points: { ediel_metering_point_id: string | null } | null }

export default async function BrpLossPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const access = await requireAdminPageAccess({ allOf: ['communication.read'] })
  if (!access.companyId) {
    return <main className="p-6"><h1 className="text-xl font-semibold">BRP-bortfall</h1><p>Välj ett bolag där du får läsa kommunikation.</p></main>
  }
  const params = await searchParams
  const db = await createSupabaseServerClient()
  const { data, error } = await db.from('ediel_brp_loss_notices')
    .select('id,environment,status,notified_at,restore_due_at,source_reference,metering_points(ediel_metering_point_id)')
    .eq('company_id', access.companyId)
    .in('status', ['open', 'overdue'])
    .order('restore_due_at', { ascending: true })
    .limit(200)
    .returns<Loss[]>()
  const write = access.permissions.includes('communication.write')

  return (
    <main className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">BRP-bortfall</h1>
      <p>När nätet meddelar att balansansvaret upphört får balansansvaret återställas inom tio vardagar, dock högst femton kalenderdagar, från dagen efter den första underrättelsen (gäller från 2027-01-01). Registreringen skapar en uppgift med fristen.</p>
      {params.status === 'invalid-time' && <p role="alert">Bortfallet sparades inte. Kontrollera datum och svensk tid. Om klockslaget inträffar två gånger behöver du välja sommartid eller vintertid.</p>}
      {params.status === 'registered' && <p role="status">Bortfallet är registrerat och uppgiften skapad.</p>}
      {params.status === 'existing' && <p role="status">Bortfallet var redan registrerat.</p>}

      <section>
        <h2 className="mb-2 text-lg font-semibold">Öppna bortfall</h2>
        {error ? <p role="alert">Bortfallen kunde inte läsas med aktuell behörighet.</p> : !data?.length ? <p>Inga öppna bortfall.</p> : (
          <table className="w-full text-left text-sm">
            <thead><tr><th>Anläggning</th><th>Miljö</th><th>Underrättelse</th><th>Frist</th><th>Status</th><th>Referens</th></tr></thead>
            <tbody>{data.map((loss) => (
              <tr key={loss.id} className="border-t">
                <td>{loss.metering_points?.ediel_metering_point_id ?? '–'}</td>
                <td>{loss.environment}</td>
                <td>{stockholm(loss.notified_at)}</td>
                <td>{stockholm(loss.restore_due_at)}</td>
                <td>{STATUS[loss.status] ?? loss.status}</td>
                <td className="break-all">{loss.source_reference}</td>
              </tr>))}
            </tbody>
          </table>)}
      </section>

      {write && (
        <form action={registerBrpLossAction} className="space-y-3 rounded border border-slate-300 p-4">
          <h2 className="text-lg font-semibold">Registrera bortfall</h2>
          <input type="hidden" name="companyId" value={access.companyId} />
          <label className="block">Anläggningens ID (UUID)<input name="meteringPointId" className={field} required /></label>
          <label className="block">Miljö<select name="environment" className={field} defaultValue="test"><option value="test">Test</option><option value="production">Produktion</option></select></label>
          <label className="block">Första underrättelsen (svensk tid)<input type="datetime-local" name="notifiedAt" className={field} required /></label>
          <label className="block">Vid övergång till vintertid
            <select name="notifiedOffset" className={field} defaultValue="">
              <option value="">Automatiskt för entydiga klockslag</option>
              <option value="120">Första gången – sommartid (UTC+02)</option>
              <option value="60">Andra gången – vintertid (UTC+01)</option>
            </select>
          </label>
          <label className="block">Underrättelsens referens<input name="sourceReference" className={field} maxLength={500} required /></label>
          <label className="block">Underrättelsens text<textarea name="noticeText" className={field} rows={4} maxLength={20000} required /></label>
          <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Registrera</button>
        </form>
      )}
    </main>
  )
}
