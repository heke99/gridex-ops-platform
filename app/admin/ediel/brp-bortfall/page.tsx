import { adminProblem } from '@/lib/admin/adminProblem'
import CustomerPointPicker from '@/components/admin/CustomerPointPicker'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { BRP_LOSS_REASONS } from '@/lib/ediel/brpLoss'
import { interruptBrpLossAction, registerBrpLossAction } from './actions'

export const dynamic = 'force-dynamic'

const field = 'mt-1 block w-full rounded border border-slate-400 p-2'
const STATUS: Record<string, string> = { open: 'Öppen', overdue: 'Fristen passerad' }
const stockholm = (iso: string) =>
  new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'long', timeZone: 'Europe/Stockholm' }).format(new Date(iso))

type Loss = { id: string; environment: string; status: string; notified_at: string; restore_due_at: string; source_reference: string;
  obstacle_reason: keyof typeof BRP_LOSS_REASONS | null; obstacle_at: string | null; obstacle_reference: string | null
  metering_points: { ediel_metering_point_id: string | null } | null }

function ObstacleFields({ required = false }: { required?: boolean }) {
  return <fieldset className="space-y-2 rounded border border-slate-300 p-3">
    <legend className="font-semibold">Hinder för återställning</legend>
    <label className="block">Vad har hänt?
      <select name="reason" className={field} defaultValue="" required={required}>
        <option value="">{required ? 'Välj ett hinder' : 'Inget hinder registrerat'}</option>
        {Object.entries(BRP_LOSS_REASONS).map(([reason, label]) => <option key={reason} value={reason}>{label}</option>)}
      </select>
    </label>
    <label className="block">När hindret inträffade (svensk tid)
      <input type="datetime-local" name="occurredAt" className={field} required={required} />
    </label>
    <label className="block">Vid övergång till vintertid
      <select name="occurredOffset" className={field} defaultValue="">
        <option value="">Automatiskt för entydiga klockslag</option>
        <option value="120">Första gången – sommartid (UTC+02)</option>
        <option value="60">Andra gången – vintertid (UTC+01)</option>
      </select>
    </label>
    <label className="block">Referens till underlaget för hindret
      <input name="evidenceReference" className={field} maxLength={500} required={required} />
    </label>
  </fieldset>
}

export default async function BrpLossPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const access = await requireAdminPageAccess({ allOf: ['communication.read'] })
  if (!access.companyId) {
    return <main className="p-6"><h1 className="text-xl font-semibold">Balansansvarig saknas</h1><p>Välj ett bolag där du får läsa kommunikation.</p></main>
  }
  const params = await searchParams
  const db = await createSupabaseServerClient()
  const companyId = access.companyId
  const read = (statuses: string[], order: string, ascending: boolean) => db.from('ediel_brp_loss_notices')
    .select('id,environment,status,notified_at,restore_due_at,source_reference,obstacle_reason,obstacle_at,obstacle_reference,metering_points(ediel_metering_point_id)')
    .eq('company_id', companyId)
    .in('status', statuses)
    .order(order, { ascending })
    .limit(200)
    .returns<Loss[]>()
  const [{ data, error }, interrupted] = await Promise.all([
    read(['open', 'overdue'], 'restore_due_at', true),
    read(['interrupted'], 'obstacle_at', false),
  ])
  const write = access.permissions.includes('communication.write')

  return (
    <main className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">Balansansvarig saknas</h1>
      <p>När nätet meddelar att balansansvaret upphört får balansansvaret återställas inom tio vardagar, dock högst femton kalenderdagar, från dagen efter den första underrättelsen (gäller från 2027-01-01). Ett styrkt hinder stoppar möjligheten att återställa balansansvaret. Registrera det direkt eller komplettera ett öppet bortfall när hindret blir känt.</p>
      {params.status === 'invalid-time' && <p role="alert">Bortfallet sparades inte. Kontrollera datum och svensk tid. Om klockslaget inträffar två gånger behöver du välja sommartid eller vintertid.</p>}
      {params.status === 'invalid-obstacle' && <p role="alert">Kontrollera hindret, datumet, klockslaget och referensen till underlaget. Välj sommartid eller vintertid om klockslaget inträffar två gånger.</p>}
      {params.status === 'obstacle-conflict' && <p role="alert">Bortfallet är inte längre öppet eller har redan ett annat registrerat hinder. Kontrollera uppgifterna.</p>}
      {params.status === 'interrupted' && <p role="status">Hindret är registrerat. Ingen återställningsfrist gäller.</p>}
      {params.status === 'registered' && <p role="status">Bortfallet är registrerat och uppgiften skapad.</p>}
      {params.status === 'existing' && <p role="status">Bortfallet var redan registrerat.</p>}

      <section>
        <h2 className="mb-2 text-lg font-semibold">Öppna bortfall</h2>
        {error ? <p role="alert">{adminProblem('GX-EDIEL-BRP-BORTFALL-01', 'Bortfallen kunde inte läsas med aktuell behörighet.', 'access')}</p> : !data?.length ? <p>Inga öppna bortfall.</p> : (
          <table className="w-full text-left text-sm">
            <thead><tr><th>Anläggning</th><th>Miljö</th><th>Underrättelse</th><th>Frist</th><th>Status</th><th>Referens</th>{write && <th>Åtgärd</th>}</tr></thead>
            <tbody>{data.map((loss) => (
              <tr key={loss.id} className="border-t">
                <td>{loss.metering_points?.ediel_metering_point_id ?? '–'}</td>
                <td>{loss.environment}</td>
                <td>{stockholm(loss.notified_at)}</td>
                <td>{loss.status === 'interrupted' ? '–' : stockholm(loss.restore_due_at)}</td>
                <td>{STATUS[loss.status] ?? loss.status}</td>
                <td className="break-all">{loss.source_reference}</td>
                {write && <td>{loss.status === 'open' && <details>
                  <summary className="cursor-pointer">Ange hinder</summary>
                  <form action={interruptBrpLossAction} className="mt-2 min-w-56 space-y-3">
                    <input type="hidden" name="companyId" value={companyId} />
                    <input type="hidden" name="lossId" value={loss.id} />
                    <ObstacleFields required />
                    <button className="rounded bg-slate-900 px-4 py-2 text-white">Registrera hinder</button>
                  </form>
                </details>}</td>}
              </tr>))}
            </tbody>
          </table>)}
      </section>

      {interrupted.error ? <p role="alert">{adminProblem('GX-EDIEL-BRP-BORTFALL-02', 'Registrerade hinder kunde inte läsas.')}</p> : !!interrupted.data?.length && (
        <section>
          <h2 className="mb-2 text-lg font-semibold">Bortfall utan möjlighet till återställning</h2>
          <ul className="divide-y rounded border p-3">
            {interrupted.data.map(loss => <li key={loss.id} className="py-2 text-sm">
              <strong>{loss.metering_points?.ediel_metering_point_id ?? 'Anläggnings-id saknas'} · {loss.environment === 'production' ? 'Produktion' : 'Test'}</strong>
              <p>Första underrättelse {stockholm(loss.notified_at)} · {loss.source_reference}</p>
              <p>{loss.obstacle_reason && BRP_LOSS_REASONS[loss.obstacle_reason]} {loss.obstacle_at && stockholm(loss.obstacle_at)} · {loss.obstacle_reference}</p>
            </li>)}
          </ul>
        </section>
      )}

      {write && (
        <form action={registerBrpLossAction} className="space-y-3 rounded border border-slate-300 p-4">
          <h2 className="text-lg font-semibold">Registrera bortfall</h2>
          <input type="hidden" name="companyId" value={access.companyId} />
          <CustomerPointPicker mode="point" fields={{ meteringPointId: 'meteringPointId' }} />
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
          <ObstacleFields />
          <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Registrera</button>
        </form>
      )}
    </main>
  )
}
