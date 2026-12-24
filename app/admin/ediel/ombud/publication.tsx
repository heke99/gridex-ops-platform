import {supabaseService} from '@/lib/supabase/service'
import {savePublicationAction} from './actions'

export async function Publication({company}:{company:string}) {
  const {data,error} = await supabaseService.rpc('gridex_agent_publication_v1',{p_company_id:company})
  if (error || !data) return <p role="alert">Publiceringsdagen kunde inte kontrolleras.</p>
  return <section className="space-y-2 rounded border p-4">
    <h2 className="font-semibold">Nytt bolag · aktörstest i produktion</h2>
    {data.taskOpen && <p role="alert" className="font-semibold text-amber-900">Följ upp bolagets aktörstest</p>}
    {data.publishedOn && <p>Publicerat {data.publishedOn} · Sista dag {data.deadline} · {data.approved
      ? 'Godkänt' : data.daysLeft < 0 ? 'Tiden har gått ut' : data.daysLeft+' dagar kvar'}</p>}
    <form key={company + ":" + (data.publishedOn ?? "")} action={savePublicationAction} className="flex flex-wrap gap-3">
      <input type="hidden" name="company_id" value={company}/>
      <label>Publiceringsdag <input required className="rounded border p-2" name="published_on" type="date" defaultValue={data.publishedOn ?? ''}/></label>
      <button className="rounded border p-2">{data.publishedOn ? 'Rätta publiceringsdag' : 'Spara publiceringsdag'}</button>
    </form>
  </section>
}
