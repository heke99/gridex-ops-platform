import Link from 'next/link'
import { cache } from 'react'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { saveAreasAction } from './area-actions'

type Environment = 'test' | 'production'
const report = z.object({
  ready: z.boolean(),
  expected: z.array(z.string()),
  areas: z.array(z.object({
    code: z.string().nullable(), expected: z.boolean(),
    consumption: z.string().nullable(), production: z.string().nullable(),
  })),
})

const readAreas = cache(async (company: string, env: Environment) => {
  const { data, error } = await supabaseService.rpc('gridex_admin_supplier_areas_v1', {
    p_company_id: company, p_environment: env,
  })
  const parsed = report.safeParse(data)
  return !error && parsed.success ? parsed.data : null
})

export async function areasReady(company: string, env: Environment) {
  return (await readAreas(company, env))?.ready === true
}

export async function Areas({ company, env }: { company: string; env: Environment }) {
  const result = await readAreas(company, env)
  if (!result) return <p role="alert">Det gick inte att läsa bolagets nätområden och balansansvariga.</p>
  return <div className="space-y-4">
    <form action={saveAreasAction} className="space-y-3">
      <input type="hidden" name="company_id" value={company} />
      <input type="hidden" name="environment" value={env} />
      <label className="block">Ange bolagets nätområden, minst en kod och en kod per rad.
        <textarea name="codes" required rows={4} defaultValue={result.expected.join('\n')} className="mt-1 block w-full rounded border p-2" />
      </label>
      <button className="rounded border px-3 py-2">Spara nätområden</button>
    </form>
    <p>Registrera balansansvarig för båda riktningarna i varje område. En annan handläggare ska godkänna varje uppgift.</p>
    <ul className="space-y-2">
      {result.areas.map(area => <li key={area.code ?? ''} className="rounded border p-3">
        <strong>{area.code ?? 'Nätområdeskod saknas'}</strong>
        {!area.expected && <p className="text-amber-900">{area.code
          ? 'Hittat på en mätpunkt eller ett avtal. Kontrollera området och lägg till det i listan om uppgiften stämmer.'
          : 'Komplettera uppgifterna på mätpunkten eller avtalet.'}</p>}
        <p>Förbrukning · {area.consumption ?? 'saknas'}</p>
        <p>Produktion · {area.production ?? 'saknas'}</p>
      </li>)}
    </ul>
    <Link className="underline" href={'/admin/ediel/signed-brp-declarations?companyId='+company+'#balansansvariga'}>Öppna registret för balansansvariga</Link>
  </div>
}
