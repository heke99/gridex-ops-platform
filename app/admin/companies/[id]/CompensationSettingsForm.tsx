import { adminProblem } from '@/lib/admin/adminProblem'
import type { CompensationSettings } from '@/lib/production/companySettings'
import CompensationFields, { CompensationNotes } from '@/components/admin/production/company/CompensationFields'
import { saveCompensationSettingsAction } from './production-actions'

export default function CompensationSettingsForm({ companyId, settings }: { companyId: string; settings: CompensationSettings | null }) {
  if (!settings) return <p role="alert" className="rounded-3xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">{adminProblem('GX-COMPANIES-D28', 'Inställningarna för ersättning kunde inte läsas. Läs in sidan igen.')}</p>
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-black text-slate-950">Ersättning för kundens elproduktion</h2>
      <CompensationNotes settings={settings} />
      <form action={saveCompensationSettingsAction} className="mt-4 grid gap-4 md:grid-cols-2">
        <input type="hidden" name="company_id" value={companyId} />
        <CompensationFields settings={settings} />
        <div className="md:col-span-2"><button className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-black text-white hover:bg-emerald-800">Spara</button></div>
      </form>
    </section>
  )
}
