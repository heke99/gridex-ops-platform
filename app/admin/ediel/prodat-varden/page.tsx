import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import { unstable_rethrow } from 'next/navigation'
import { readProdatValueTasks } from '@/lib/ediel/prodat/valueReviewTasks'

export const dynamic = 'force-dynamic'

type Params = { environment?: string; direction?: string; page?: string }
const control = 'ml-2 rounded border border-slate-400 bg-white p-2'

export default async function ProdatValuesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams
  const environment = params.environment === 'test' ? 'test' : 'production'
  const direction = params.direction === 'inbound' ? 'inbound' : 'outbound'
  const page = params.page && /^[1-9]\d{0,7}$/.test(params.page) ? Number(params.page) : 1
  const href = (n: number) => `/admin/ediel/prodat-varden?environment=${environment}&direction=${direction}&page=${n}`
  const incoming = direction === 'inbound'
  let result
  try {
    result = await readProdatValueTasks({ environment, direction, page })
  } catch (error) {
    unstable_rethrow(error)
    return <section className="p-6"><h1 className="text-2xl font-semibold">Uppgifter för avtalsärenden</h1>
      <p role="alert">{adminProblem('GX-EDIEL-PRODAT-VARDEN-01', 'Uppgifterna kunde inte läsas. Kontrollera att du valt ett bolag där du får läsa kommunikation och kunder.', 'access')}</p>
    </section>
  }
  return <section className="mx-auto max-w-5xl space-y-5 p-6 text-slate-900">
    <h1 className="text-2xl font-semibold">Uppgifter för avtalsärenden</h1>
    <form className="flex flex-wrap items-center gap-4 rounded-lg border p-4">
      <label>Miljö<select className={control} name="environment" defaultValue={environment}>
        <option value="production">Produktion</option><option value="test">Test</option>
      </select></label>
      <label>Meddelanden<select className={control} name="direction" defaultValue={direction}>
        <option value="outbound">Egna</option><option value="inbound">Mottagna</option>
      </select></label>
      <button className="rounded bg-slate-900 px-4 py-2 text-white">Visa uppgifter</button>
    </form>
    <h2 className="text-xl font-semibold">{incoming ? 'Mottagna meddelanden' : 'Utkast, fel och omsändningar'} · {environment === 'test' ? 'Test' : 'Produktion'}</h2>
    <p>{incoming
      ? 'Jämför varje avvikelse med objektets tidigare uppgifter. Granskningen påverkar inte svaret till avsändaren.'
      : 'Rätta fel i underlaget före sändning. Kontrollera även varningar. Vid omsändning ska det skickade originalet bevaras.'}</p>
    {result.historyUnavailable && <p role="alert" className="rounded bg-amber-50 p-3 text-amber-950">
      {adminProblem('GX-EDIEL-PRODAT-VARDEN-02', 'Historiken kunde inte läsas. Uppgifterna för mottagna meddelanden är ofullständiga.')}
    </p>}
    <p>Sida {page} · {result.checked} meddelanden på sidan · {result.tasks.length} uppgifter</p>
    {!result.tasks.length && !result.historyUnavailable && <p role="status">{result.checked
      ? 'Inga uppgifter att hantera på den här sidan.'
      : 'Inga meddelanden att visa på den här sidan. Kontrollera miljö och meddelanderiktning.'}</p>}
    {result.tasks.length > 0 && <ul className="divide-y rounded-lg border bg-white">
      {result.tasks.map((task, index) => <li key={index} className="space-y-2 p-4">
        <h3 className="font-semibold">
          <span className={task.severity === 'error' ? 'text-red-800' : 'text-amber-800'}>
            {task.severity === 'error' ? 'Rätta före sändning' : 'Kontrollera'}
          </span>
          {' · '}{task.messageCode}{task.retry ? ' · Omsändning' : ''}
          {task.line > 0 && ` · Objekt ${task.line}`}{task.field && ` · Fält ${task.field}`}
        </h3>
        <p>{task.description}</p>
        <p className="break-all text-sm text-slate-600">Meddelande {task.messageId}</p>
        {!incoming && <Link className="inline-block underline" prefetch={false}
          href={`/admin/ediel/prodat-recovery?messageId=${task.messageId}`}>Öppna rättelse av avtalsärenden</Link>}
      </li>)}
    </ul>}
    <nav aria-label="Meddelandesidor" className="flex gap-4">
      {page > 1 && <Link className="underline" href={href(page - 1)}>Nyare meddelanden</Link>}
      {result.hasNext && <Link className="underline" href={href(page + 1)}>Äldre meddelanden</Link>}
    </nav>
  </section>
}
