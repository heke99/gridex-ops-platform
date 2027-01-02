import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import { RolePanel } from './roles'
import AdminHeader from '@/components/admin/AdminHeader'
import { hasPermissionRequirement } from '@/lib/admin/accessModel'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { LAST_RESORT_READ_PERMISSIONS, LAST_RESORT_WRITE_PERMISSIONS } from '@/lib/ediel/lastResort/caseModel'
import { readLastResortOptions } from '@/lib/ediel/lastResort/caseService'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { registerLastResortAreaSourceAction, reviewLastResortAreaSourceAction } from '../actions'
import { LAST_RESORT_PATH, readFeedback } from '../feedback'
import { Feedback, field } from '../parts'

export const dynamic = 'force-dynamic'

type SourceRow = {
  id: string; environment: string; kind: 'area_link' | 'publication'; area_code: string; area_version: string; grid_owner_id: string
  valid_from: string; valid_until: string | null; source_reference: string; publisher: string; published_on: string | null; retrieved_on: string | null
  metering_point_id: string | null; grid_area_code: string | null; supplier_name: string | null; supplier_org_number: string | null; supplier_ediel_id: string | null
  registered_by: string; reviewed_at: string | null; withdrawn_at: string | null; withdrawn_reason: string | null
}
const COLUMNS = 'id,environment,kind,area_code,area_version,grid_owner_id,valid_from,valid_until,source_reference,publisher,published_on,retrieved_on,metering_point_id,grid_area_code,supplier_name,supplier_org_number,supplier_ediel_id,registered_by,reviewed_at,withdrawn_at,withdrawn_reason'

export default async function LastResortAreasPage({ searchParams }: { searchParams: Promise<{ ok?: string | string[]; error?: string | string[] }> }) {
  const access = await requireAdminPageAccess({ allOf: LAST_RESORT_READ_PERMISSIONS })
  const feedback = readFeedback(await searchParams)
  if (!access.companyId) {
    return <main className="p-6"><h1 className="text-xl font-semibold">Områden och publicerade leverantörer</h1><p>Välj ett bolag för att se och registrera uppgifter.</p></main>
  }
  const companyId = access.companyId
  const canWrite = access.isPlatformAdmin || hasPermissionRequirement(access.permissions, { allOf: LAST_RESORT_WRITE_PERMISSIONS })
  const db = await createSupabaseServerClient()
  const [options, sources] = await Promise.all([
    readLastResortOptions({ companyId, actorUserId: access.userId }).catch(() => null),
    db.from('last_resort_area_sources' as never).select(COLUMNS).eq('company_id', companyId).order('registered_at', { ascending: false }).limit(200),
  ])
  const rows = (sources.data ?? []) as unknown as SourceRow[]
  const owners = new Map(options?.gridOwners.map(owner => [owner.id, owner.name]))
  const ownerSelect = <label className={field.label}>Systemansvarig för området
    <select name="grid_owner_id" required defaultValue="" className={field.control}><option value="">Välj systemansvarig</option>
      {options?.gridOwners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}{owner.edielId ? ` · ${owner.edielId}` : ''}</option>)}</select>
  </label>
  const shared = (publication: boolean) => <>
    <label className={field.label}>Områdets beteckning<input name="area_code" required maxLength={100} autoComplete="off" className={field.control} /></label>
    <label className={field.label}>Områdesversion<input name="area_version" required maxLength={100} autoComplete="off" className={field.control} /></label>
    {ownerSelect}
    <label className={field.label}>Utgivare<input name="publisher" required maxLength={200} autoComplete="off" className={field.control} /></label>
    <label className={field.label}>Gäller från<input name="valid_from" type="date" required className={field.control} /></label>
    <label className={field.label}>Gäller inte längre från<input name="valid_until" type="date" className={field.control} /></label>
    <label className="flex items-center gap-2 text-sm sm:col-span-2"><input name="open_ended" type="checkbox" value="yes" className="size-5" />Källan anger att uppgiften gäller tills vidare</label>
    <label className={field.label}>Publicerad<input name="published_on" type="date" required={publication} className={field.control} /></label>
    <label className={field.label}>Hämtad<input name="retrieved_on" type="date" required={publication} className={field.control} /></label>
    <label className={field.wide}>Källa, webbadress eller dokumentreferens<input name="source_reference" required maxLength={500} autoComplete="off" className={field.control} /></label>
  </>

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <AdminHeader title="Områden och publicerade leverantörer" subtitle="Underlag för vem som är leveransskyldig sistahandsleverantör en viss dag." />
      <Link className="underline" href={LAST_RESORT_PATH}>Ärenden om sistahandsleverans</Link>
      <Feedback value={feedback} />
      <p>
        Nätområdet (F260) räcker inte. Koppla varje anläggning till det område som omfattas av intäktsramen och registrera vilken leverantör den systemansvariga har publicerat (12 kap. 5 §).
        Utan granskad koppling och publicering för händelsedagen väljer systemet ingen leverantör. En annan person än den som registrerade uppgiften granskar den.
      </p>

      {options?.company.id === companyId && await RolePanel({ options, canWrite, userId: access.userId })}

      <section aria-labelledby="uppgifter" className="space-y-3">
        <h2 id="uppgifter" className="text-lg font-semibold">Registrerade uppgifter</h2>
        {sources.error ? <p role="alert">{adminProblem('GX-EDIEL-LAST-RESORT-AREAS-01', 'Uppgifterna kunde inte läsas med aktuell behörighet.', 'access')}</p>
          : rows.length === 0 ? <p>Inga områden eller publiceringar är registrerade.</p>
            : <ul className="divide-y rounded border border-slate-300">
              {rows.map(row => <li key={row.id} className="space-y-2 p-3 text-sm">
                <p className="font-medium">
                  {row.kind === 'area_link' ? `Områdeskoppling ${row.area_code}` : `${row.supplier_name} · ${row.area_code}`} · version {row.area_version}
                  {row.withdrawn_at ? ' · återtagen' : row.reviewed_at ? ' · granskad' : ' · väntar på granskning'}
                </p>
                <p>
                  Gäller {row.valid_from} till {row.valid_until ? `${row.valid_until} (dagen räknas inte in)` : 'tills vidare'} · {owners.get(row.grid_owner_id) ?? 'okänd systemansvarig'} · utgivare {row.publisher}
                  {row.published_on ? ` · publicerad ${row.published_on}` : ''}{row.retrieved_on ? ` · hämtad ${row.retrieved_on}` : ''}
                  {row.kind === 'publication' ? ` · org.nr ${row.supplier_org_number} · Ediel ${row.supplier_ediel_id}` : ` · nätområde ${row.grid_area_code}`}
                </p>
                <p className="break-words">Källa: {row.source_reference}</p>
                {row.withdrawn_at && <p>Skäl: {row.withdrawn_reason}</p>}
                {canWrite && !row.withdrawn_at && <form action={reviewLastResortAreaSourceAction} className="flex flex-wrap items-end gap-3">
                  <input type="hidden" name="source_id" value={row.id} />
                  <label className={`${field.label} grow`}>Hur uppgiften och utgivarens behörighet kontrollerades, eller skälet till återtagandet
                    <input name="note" required maxLength={1000} autoComplete="off" className={field.control} /></label>
                  {!row.reviewed_at && row.registered_by !== access.userId && <button type="submit" name="decision" value="approve" className="min-h-11 rounded bg-blue-700 px-4 text-white">Godkänn</button>}
                  <button type="submit" name="decision" value="withdraw" className="min-h-11 rounded border border-slate-400 bg-white px-4">Återta</button>
                </form>}
              </li>)}
            </ul>}
      </section>

      {canWrite && (!options ? <p role="alert">{adminProblem('GX-EDIEL-LAST-RESORT-AREAS-02', 'Formulären kunde inte läsas. Ladda om sidan och försök igen.')}</p> : <>
        <form action={registerLastResortAreaSourceAction} className="grid gap-4 rounded border border-slate-300 p-4 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Koppla en anläggning till ett område</h2>
          <input type="hidden" name="kind" value="area_link" />
          <label className={field.label}>Anläggnings-id<input name="point_reference" required maxLength={50} autoComplete="off" className={field.control} /></label>
          <label className={field.label}>Nätområde (F260)<input name="grid_area_code" required maxLength={35} autoComplete="off" className={field.control} /></label>
          {shared(false)}
          <button type="submit" className={field.submit}>Registrera koppling</button>
        </form>
        <form action={registerLastResortAreaSourceAction} className="grid gap-4 rounded border border-slate-300 p-4 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Registrera publicerad sistahandsleverantör</h2>
          <input type="hidden" name="kind" value="publication" />
          <label className={field.label}>Leverantörens namn<input name="supplier_name" required maxLength={200} autoComplete="off" className={field.control} /></label>
          <label className={field.label}>Organisationsnummer<input name="supplier_org_number" required maxLength={20} autoComplete="off" className={field.control} /></label>
          <label className={field.label}>Ediel-id, fem siffror<input name="supplier_ediel_id" required maxLength={10} inputMode="numeric" autoComplete="off" className={field.control} /></label>
          {shared(true)}
          <button type="submit" className={field.submit}>Registrera publicering</button>
        </form>
      </>)}
    </main>
  )
}
