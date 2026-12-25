import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { registerOwnSupplierAction } from './own-supplier-actions'

type SupplierCompany = {
  id: string
  name: string
  status?: string | null
  actor_role?: string | null
  org_number?: string | null
}

export async function OwnSupplier({ company }: { company: SupplierCompany }) {
  if (company.status !== 'active' || company.actor_role !== 'supplier') return null
  const { data: row, error } = await tenantSelect(company.id, 'electricity_suppliers', 'name,org_number,is_active')
    .eq('is_own_supplier', true).maybeSingle()
  const data = row as { name: string; org_number: string | null; is_active: boolean } | null
  return (
    <section id="own-supplier" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-800">
      <h2 className="text-lg font-semibold">Egen elleverantör</h2>
      {error ? <p>Det gick inte att läsa bolagets egen elleverantör. Ladda om bolagskortet.</p>
        : data ? <p>{data.name} · {data.org_number}{data.is_active ? '' : ' · Inaktiv. Kontrollera leverantörsregistret.'}</p>
        : !company.org_number ? <p>Spara bolagets organisationsnummer i bolagsuppgifterna först.</p>
        : (
          <form action={registerOwnSupplierAction} className="grid gap-3">
            <input type="hidden" name="company_id" value={company.id} />
            <p>Bekräfta att {company.name} ({company.org_number}) är den nya leverantören när en kund byter till bolaget. Valet gäller bara det här bolaget.</p>
            <label className="grid max-w-sm gap-1">
              Bekräfta organisationsnumret
              <input name="confirm_org_number" autoComplete="off" required className="rounded-xl border border-slate-300 p-2" />
            </label>
            <button type="submit" className="justify-self-start rounded-xl bg-emerald-800 px-4 py-2 font-semibold text-white">
              Registrera bolaget som egen elleverantör
            </button>
          </form>
        )}
    </section>
  )
}
