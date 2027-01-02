import { adminProblem } from '@/lib/admin/adminProblem'
import { automaticMeteringRequestsEnabled } from '@/lib/metering/requestSettings'
import { setAutomaticMeteringRequestsAction } from './metering-request-actions'

export default async function MeteringRequestSettings({ companyId }: { companyId: string }) {
  const enabled = await automaticMeteringRequestsEnabled(companyId).catch(() => null)
  return <section id="metering-requests" className="space-y-3 rounded-3xl border border-slate-200 bg-white p-6 text-sm shadow-sm">
    <h2 className="text-lg font-bold">Automatisk begäran om mätvärden</h2>
    {enabled === null ? <p role="alert">{adminProblem('GX-COMPANIES-D29', 'Inställningen kunde inte läsas.')}</p> : <>
      <p>{enabled
        ? 'På. Månadsjobbet skickar själv en begäran till nätägaren när mätvärden saknas.'
        : 'Av. Månadsjobbet skapar uppgiften Begär mätvärden när mätvärden saknas. Inget skickas förrän en medarbetare begär dem.'}</p>
      <form action={setAutomaticMeteringRequestsAction}>
        <input type="hidden" name="company_id" value={companyId} />
        <input type="hidden" name="enabled" value={enabled ? 'off' : 'on'} />
        <button className="rounded-xl border border-slate-300 px-4 py-2 font-semibold">{enabled ? 'Stäng av för bolaget' : 'Slå på för bolaget'}</button>
      </form>
      <p>Bara superadmin kan ändra inställningen.</p>
    </>}
  </section>
}
