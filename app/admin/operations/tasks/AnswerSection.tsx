import { adminProblem } from '@/lib/admin/adminProblem'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAnswerPage, readAnswerView } from '@/lib/ediel/answers/gridOwnerAnswer'
import AnswerForm from './AnswerForm'
import { CustomerGaps } from './CustomerGaps'

/** Svaret till nätägaren, överst när en sådan uppgift är öppnad från mejlet eller listan. */
export default async function AnswerSection({ client, taskId, isPlatformAdmin, canReadCustomer }: {
  client: Pick<SupabaseClient, 'from' | 'rpc'>; taskId: string; isPlatformAdmin: boolean; canReadCustomer: boolean
}) {
  const loaded = await readAnswerView(client, taskId)
    .then(async view => view && { view, page: await readAnswerPage(client, view, { isPlatformAdmin, canReadCustomer }) })
    .catch(() => null)
  return <section id="svara" aria-label="Svara nätägaren" className="max-w-4xl space-y-4">
    <h2 className="text-xl font-semibold text-slate-950">Svara nätägaren</h2>
    {loaded ? <CustomerGaps view={loaded.view} showLinks={isPlatformAdmin || canReadCustomer} /> : null}
    {loaded ? <AnswerForm key={`${loaded.view.companyId}:${taskId}:${loaded.view.messageId}`} view={loaded.view} page={loaded.page} isPlatformAdmin={isPlatformAdmin} now={new Date().toISOString()} />
      : <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{adminProblem('GX-OPERATIONS-D143', 'Svaret kunde inte läsas in. Läs in sidan igen.')}</p>}
  </section>
}
