import Link from 'next/link'
import { readListRows } from '@/lib/db/readListRows'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { archiveContext } from '../accessContext'
import { changeArchiveAccess } from './actions'

export const dynamic = 'force-dynamic'

const member = z.object({
    userId: z.string().uuid(), name: z.string().nullable(), email: z.string().nullable(),
    enabled: z.boolean(), eligible: z.boolean(),
})
const receipt = z.object({ companyId: z.string().uuid(), members: z.array(z.unknown()) })

async function listMembers(companyId: string) {
  try {
    const db = await createSupabaseServerClient()
    const { data, error } = await db.rpc('gridex_metering_archive_members_v1', { p_company_id: companyId })
    const parsed = receipt.safeParse(data)
    if (error || !parsed.success || parsed.data.companyId !== companyId) return null
    return readListRows('archive_members', parsed.data.members, member)
  } catch {
    return null
  }
}

export default async function ArchiveAccessPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const context = await archiveContext()
  if (!context?.owner) return <section className="space-y-4 p-6">
    <h1 className="text-2xl font-semibold">Åtkomst till mätvärdesarkivet</h1>
    <p>Bara bolagets ägare kan ändra åtkomsten till arkivet.</p>
    <Link href="/admin/ediel/metering-archive" className="underline">Till mätvärdesarkivet</Link>
  </section>
  const { companyId, userId } = context
  const members = (await listMembers(companyId))?.filter(person => person.userId !== userId && (person.eligible || person.enabled))
  const params = await searchParams
  return <section className="mx-auto max-w-3xl space-y-5 p-6">
    <Link href="/admin/ediel/metering-archive" className="underline">Till mätvärdesarkivet</Link>
    <h1 className="text-2xl font-semibold">Åtkomst till mätvärdesarkivet</h1>
    <p>Välj vilka personer som får läsa låsta mätvärden i det valda bolaget. Varje läsning loggas med angiven grund.</p>
    {params.error && <p role="alert">Ändringen kunde inte bekräftas. Kontrollera listan och valt bolag.</p>}
    {params.ok === 'granted' && <p role="status">Åtkomsten är tilldelad.</p>}
    {params.ok === 'revoked' && <p role="status">Åtkomsten är återkallad.</p>}
    {!members ? <p role="alert">Listan kunde inte hämtas.</p> : members.length === 0 ?
      <p>Det finns inga andra handläggare att välja.</p> :
      <ul className="divide-y rounded border px-4">{members.map(person => <li key={person.userId} className="flex flex-wrap items-center justify-between gap-3 py-4">
        <div className="break-all">
          <p className="font-medium">{person.name || person.email || person.userId}</p>
          {person.name && <p className="text-sm">{person.email || person.userId}</p>}
          <p>{person.enabled ? 'Tilldelad åtkomst' : 'Ingen åtkomst'}</p>
        </div>
        <form action={changeArchiveAccess}>
          <input type="hidden" name="companyId" value={companyId}/>
          <input type="hidden" name="ownerId" value={userId}/>
          <input type="hidden" name="userId" value={person.userId}/>
          <button type="submit"
            aria-label={(person.enabled ? 'Återkalla åtkomst för ' : 'Ge åtkomst till ') + (person.name || person.email || person.userId)}
            className="rounded border px-3 py-2" name="enabled" value={String(!person.enabled)}>
            {person.enabled ? 'Återkalla åtkomst' : 'Ge åtkomst'}
          </button>
        </form>
      </li>)}</ul>}
  </section>
}
