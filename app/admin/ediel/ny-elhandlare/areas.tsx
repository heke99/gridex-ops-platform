import { adminProblem } from '@/lib/admin/adminProblem'
import { readListRows } from '@/lib/db/readListRows'
import Link from 'next/link'
import { cache } from 'react'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { saveAreasAction } from './area-actions'

type Environment = 'test' | 'production'
const areaRow = z.object({
    code: z.string().nullable(), expected: z.boolean(),
    consumption: z.string().nullable(), production: z.string().nullable(),
})
const report = z.object({
  ready: z.boolean(),
  expected: z.array(z.string()),
  areas: z.array(z.unknown()),
})

const readAreas = cache(async (company: string, env: Environment) => {
  const { data, error } = await supabaseService.rpc('gridex_admin_supplier_areas_v1', {
    p_company_id: company, p_environment: env,
  })
  const parsed = report.safeParse(data)
  if (error || !parsed.success) return null
  const areas = readListRows('supplier_areas', parsed.data.areas, areaRow)
  const incomplete = areas.length !== parsed.data.areas.length
  // Only the independently returned full expected list can populate the form.
  return { ...parsed.data, areas, incomplete, ready: parsed.data.ready && !incomplete }
})

export async function areasReady(company: string, env: Environment) {
  return (await readAreas(company, env))?.ready === true
}

export async function Areas({ company, env }: { company: string; env: Environment }) {
  const result = await readAreas(company, env)
  if (!result) return <p role="alert">{adminProblem('GX-AREAS-READ', 'Det gick inte att läsa bolagets nätområden och balansansvariga.')}</p>
  return <div className="space-y-4">
    {result.incomplete && <p role="alert">{adminProblem('GX-AREAS-ROW', 'Vissa nätområden kunde inte visas. Beredskapen är inte bekräftad.', 'repair')}</p>}
    <form action={saveAreasAction} className="space-y-3">
      <input type="hidden" name="company_id" value={company} />
      <input type="hidden" name="environment" value={env} />
      <label className="block">Ange bolagets nätområden, minst en kod och en kod per rad.
        <textarea name="codes" required rows={4} defaultValue={result.expected.join('\n')} className="mt-1 block w-full rounded border p-2" />
      </label>
      <button className="rounded border px-3 py-2">Spara nätområden</button>
    </form>
    <p>Registrera bolagets balansansvarig för hela Sverige en gång. Giltiga undantag går före för sitt område och sin riktning. Systemet kontrollerar förbrukning och produktion i varje område.</p>
    <ul className="space-y-2">
      {result.areas.map(area => <li key={area.code ?? ''} className="rounded border p-3">
        <strong>{area.code ?? 'Nätområdeskod saknas'}</strong>
        {!area.expected && <p className="text-amber-900">{area.code
          ? 'Hittat på en mätpunkt eller ett avtal. Kontrollera området och lägg till det i listan om uppgiften stämmer.'
          : 'Komplettera uppgifterna på mätpunkten eller avtalet.'}</p>}
        <p>Förbrukning · {area.consumption ?? 'saknas'}</p>
        <p>Produktion · {area.production ?? 'saknas'}</p>
        {area.expected && area.code && (!area.consumption || !area.production) && (
          <Link className="underline" href={'/admin/ediel/signed-brp-declarations?' + new URLSearchParams({
            companyId: company, environment: env, gridAreaCode: area.code,
          }) + '#balansansvariga'}>Kontrollera balansansvarig och undantag för {area.code}</Link>
        )}
      </li>)}
    </ul>
    <Link className="underline" href={'/admin/ediel/signed-brp-declarations?companyId='+company+'#balansansvariga'}>Öppna registret för balansansvariga</Link>
  </div>
}

/** Reminder on the approval page. It informs only: it never changes readiness or stops an approval. */
export async function AreasReminder({ company }: { company: string }) {
  const result = await readAreas(company, 'production')
  if (result?.ready) return null
  const missing = result?.areas.filter(area => !area.expected || !area.consumption || !area.production) ?? []
  return <section className="rounded-3xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
    <h2 className="font-black">Nätområden och balansansvariga är inte klara</h2>
    <p className="mt-2">{!result
      ? adminProblem('GX-AREAS-REMINDER', 'Uppgifterna kunde inte läsas.')
      : result.incomplete ? adminProblem('GX-AREAS-INCOMPLETE', 'Nätområdeslistan är ofullständig.', 'repair')
      : missing.length
        ? `Kontrollera ${missing.map(area => area.code ?? 'uppgift utan områdeskod').join(', ')}. Balansansvarig behövs för både förbrukning och produktion.`
        : 'Inga nätområden är angivna för bolaget.'}</p>
    <p className="mt-2">Detta gäller elleverantörer. Påminnelsen stoppar inte godkännandet.</p>
    <Link className="mt-2 inline-block underline" href={`/admin/ediel/ny-elhandlare?company=${encodeURIComponent(company)}&environment=production`}>Öppna nätområden</Link>
  </section>
}
