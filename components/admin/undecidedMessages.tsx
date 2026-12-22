import { traceApiError } from '@/lib/http/apiError'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const time = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Stockholm' })
type Row = { id: string; received_at: string | null }
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: Row[] | null; error: unknown }>

/**
 * R19: messages nobody has linked to a customer, in a company with a protected customer. The reader lacks
 * the permission, so only time and reference are shown until the link is decided. Empty for everybody else.
 */
export async function undecidedMessages({ table, companyId, family }: { table: 'ediel_messages' | 'manual_inbound_messages'; companyId?: string; family?: string }) {
  let rows: Row[] | null = null
  try {
    const client = await createSupabaseServerClient()
    const { data, error } = await (client.rpc.bind(client) as unknown as Rpc)('gridex_protected_customer_undecided_v1',
      { p_table: table, p_company_id: companyId ?? null, p_message_family: family ?? null, p_limit: 100 })
    if (error) throw error
    rows = data ?? []
  } catch (error) { traceApiError('undecided_messages', error) }
  if (rows === null) return <p role="alert" className="text-sm text-amber-900">Meddelanden som väntar på en behörig handläggare kunde inte läsas.</p>
  if (!rows.length) return null
  return <section aria-labelledby={`undecided-${table}`} className="rounded-3xl border border-slate-200 bg-white p-5">
    <h2 id={`undecided-${table}`} className="font-semibold text-slate-950">Väntar på behörig handläggare</h2>
    <p className="mt-1 text-sm text-slate-700">Meddelandena är inte kopplade till någon kund. Innehållet visas för en behörig handläggare tills kopplingen är avgjord.</p>
    <ul className="mt-3 divide-y divide-slate-200 text-sm text-slate-700">{rows.map(row =>
      <li key={row.id} className="py-2">{row.received_at ? time.format(new Date(row.received_at)) : 'Okänd tid'} · referens {row.id.slice(0, 8)}</li>)}</ul>
  </section>
}
