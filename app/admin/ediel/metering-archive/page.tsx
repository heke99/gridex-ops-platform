import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { archiveContext } from './accessContext'
import { archiveList } from './archiveReads'
import { ArchiveWorkspace } from './workspace'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

export default async function MeteringArchivePage() {
  const access = await archiveContext()
  const list = access?.canRead ? await archiveList(access.companyId,null) : null
  return (
    <section className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      <AdminHeader title="Arkiv för låsta mätvärden" subtitle="Mätvärden från tillstånd för energitjänster." />
      {access && <p>När historiken är levererad får du fortsätta använda den för det ändamål kunden godkänt
        så länge medgivandet och tidsgränserna gäller. Avsluta medgivandet när uppgiften är klar.
        Om kunden återkallar tillståndet ska användningen upphöra direkt.</p>}
      {access?.owner && <Link className="inline-block underline" prefetch={false} href="/admin/ediel/metering-archive/access">Hantera behörighet till arkivet</Link>}
      {!access ? <p role="alert">{adminProblem('GX-EDIEL-METERING-ARCHIVE-01', 'Det gick inte att bekräfta åtkomsten till arkivet. Kontrollera vilket bolag du har valt och försök igen.', 'access')}</p>
        : !list ? <p>Bolagets ägare behöver ge dig särskild behörighet för att läsa arkivet.</p>
        : !list.ok ? <p role="alert">{list.error}</p>
        : <ArchiveWorkspace key={access.companyId+access.userId} companyId={access.companyId} userId={access.userId} initial={list.data} />}
    </section>
  )
}
