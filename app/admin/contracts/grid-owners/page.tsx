import Link from 'next/link'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { confirmAgreementParty } from './actions'

type Agreement = {
  id: string
  company_id: string
  grid_owner_name: string | null
  agreement_reference: string | null
  external_agreement_number: string | null
  signed_at: string | null
  status: string
  has_document: boolean
  party_kind: 'party' | 'agent' | null
  party_name: string | null
  party_source: 'confirmed' | 'same_document' | 'unknown'
  party_revision: number
}

async function readAgreements(company: string, page: number) {
  const { data, error } = await tenantSelect(company, 'gridex_grid_owner_party_register_v1',
    'id,company_id,grid_owner_name,agreement_reference,external_agreement_number,signed_at,status,has_document,party_kind,party_name,party_source,party_revision')
    .order('id').range((page - 1) * 50, page * 50)
  const rows = (data ?? []) as unknown as Agreement[]
  if ((error && error.code !== 'PGRST103') || rows.some(row => row.company_id !== company)) {
    throw Error('Det gick inte att läsa bolagets nätägaravtal.')
  }
  return { rows, readAt: Date.now() }
}

export default async function GridOwnerContracts({ searchParams }: { searchParams: Promise<{ page?: string; result?: string }> }) {
  const actor = await requireAdminPageAccess({ anyOf: ['contracts.read'] })
  const company = actor.companyId
  if (!company) return <p>Välj ett bolag för att se nätägaravtalen.</p>
  const query = await searchParams
  const n = Number(query.page)
  const page = Number.isSafeInteger(n) && n > 0 && n < 1000000 ? n : 1
  const { rows, readAt } = await readAgreements(company, page)
  const write = actor.permissions.includes('contracts.write')
  return <main className="mx-auto max-w-4xl space-y-5 p-6 text-slate-900">
    <Link href="/admin/contracts" className="underline">Till avtalen</Link>
    <h1 className="text-2xl font-semibold">Nätägaravtal</h1>
    <p>Kontrollera vem som står på det undertecknade avtalet. Om två avtal passar stoppas utskicket även efter att du har bekräftat uppgifterna.</p>
    {query.result === 'saved' && <p role="status">Uppgifterna är sparade.</p>}
    {query.result === 'missing' && <p role="alert">Välj part eller ombud, skriv namnet och bekräfta att du har kontrollerat originalet.</p>}
    {query.result === 'failed' && <p role="alert">Det gick inte att spara. Läs om sidan och kontrollera avtalet och din behörighet.</p>}
    {!rows.length && <p>Det finns inga avtal på den här sidan.</p>}
    {rows.slice(0,50).map(row => {
      const editable = row.grid_owner_name && row.signed_at && Date.parse(row.signed_at) <= readAt &&
        (row.has_document || row.external_agreement_number?.trim()) && !['blocked','archived'].includes(row.status)
      return <section key={row.id} className="space-y-3 rounded-xl border bg-white p-5">
        <h2 className="font-semibold">{row.grid_owner_name ?? 'Nätägare saknas'}</h2>
        <p>Avtalsnummer {row.external_agreement_number || row.agreement_reference || 'saknas'}
          {row.signed_at && <> · Undertecknat {new Date(row.signed_at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })}</>}</p>
        <p>{row.party_kind === 'party' ? 'Part' : row.party_kind === 'agent' ? 'Ombud' : 'Part eller ombud saknas'} {row.party_name}</p>
        {row.party_source === 'same_document' && <p>Hämtat från en bekräftad uppgift för samma original.</p>}
        {row.party_source === 'confirmed' && <p>Kontrollerat mot originalet.</p>}
        {!editable && <p>För att bekräfta behövs ett öppet avtal med nätägare, underskriftsdatum och dokument eller avtalsnummer.</p>}
        {write && editable && <form className="space-y-3" action={confirmAgreementParty.bind(null, company, row.id, row.party_revision, page)}>
          <label className="block">Vem gäller avtalet?
            <select className="ml-2 rounded border p-2" required name="kind" defaultValue={row.party_kind ?? ''}>
              <option value="">Välj</option><option value="party">Parten själv</option><option value="agent">Ett ombud</option>
            </select>
          </label>
          <label className="block">Partens eller ombudets namn enligt originalet
            <input className="block w-full rounded border p-2" required name="name" maxLength={200} defaultValue={row.party_name ?? ''} />
          </label>
          <label className="block"><input type="checkbox" required name="checked" value="yes" /> Jag har kontrollerat uppgifterna mot originalet.</label>
          <button className="rounded bg-emerald-700 px-4 py-2 text-white">Bekräfta uppgifterna</button>
        </form>}
      </section>
    })}
    <nav className="flex gap-4">
      {page > 1 && <Link href={'/admin/contracts/grid-owners?page=' + (page - 1)}>Föregående sida</Link>}
      {rows.length > 50 && <Link href={'/admin/contracts/grid-owners?page=' + (page + 1)}>Nästa sida</Link>}
    </nav>
  </main>
}
