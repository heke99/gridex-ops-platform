import AdminActionsMenu from "@/components/admin/ui/AdminActionsMenu"
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import {
  evaluatePricingReadiness,
  listContractOffersForPricing,
  listPricingComponentRules,
} from '@/lib/billing/pricingEngine'
import { displayPricingUnit, normalizePricingUnit } from '@/lib/pricing/unitConversion'

export const dynamic = 'force-dynamic'

function componentTone(type: string) {
  if (type === 'fixed_monthly_fee') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (['spot_markup', 'fixed_markup', 'variable_fee'].includes(type)) return 'border-sky-200 bg-sky-50 text-sky-800'
  if (['green_electricity_fee', 'el_certificate'].includes(type)) return 'border-lime-200 bg-lime-50 text-lime-900'
  return 'border-slate-200 bg-slate-50 text-slate-700'
}

export default async function PricingPage() {
  const admin = await requirePlatformAdminAccess()
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const scope = user ? await getOperationalCompanyScope(user.id) : null
  const companyId = scope?.companyId ?? null
  const [offers, rules] = companyId
    ? await Promise.all([listContractOffersForPricing(companyId), listPricingComponentRules(companyId)])
    : [[], []]
  const readinessIssues = evaluatePricingReadiness({ offers, rules })
  const activeRules = rules.filter((rule) => rule.is_active)

  return (
    <div className="min-h-screen">
      <AdminHeader
        title="Prismotor – platformstyrd"
        subtitle="Prisunderlag, marknadspriser och prislåsning. Avgifter och påslag anges på avtalsprodukten."
        userEmail={admin.email}
      />

      <div className="min-w-0 space-y-4 p-4 lg:p-6 [&_input]:min-w-0 [&_input]:w-full [&_select]:min-w-0 [&_select]:w-full [&_textarea]:min-w-0 [&_textarea]:w-full">
        <AdminActionsMenu label="Prisinställningar">
          {[
            ['Spotpriser', '/admin/pricing/spot-prices'],
            ['Marknadsdatapolicy', '/admin/pricing/market-sources'],
            ['Portföljavräkningar', '/admin/pricing/portfolio-settlements'],
            ['Prisplaner', '/admin/pricing/price-plans'],
            ['Kampanjer', '/admin/pricing/campaigns'],
            ['Komponenter', '/admin/pricing/components'],
            ['Prislåsning', '/admin/pricing/period-locks'],
          ].map(([label, href]) => (
            <Link key={href} href={href} className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-800 shadow-sm hover:border-emerald-200 hover:text-emerald-800">{label}</Link>
          ))}
        </AdminActionsMenu>
        <section className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <div className="rounded-3xl border border-slate-200 bg-white p-3">
            <div className="text-sm font-medium text-slate-700">Avtalsmallar</div>
            <div className="mt-1 text-2xl font-semibold text-slate-950">{offers.length}</div>
          </div>
          <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-3">
            <div className="text-sm font-medium text-emerald-800">Aktiva komponenter</div>
            <div className="mt-1 text-2xl font-semibold text-slate-950">{activeRules.length}</div>
          </div>
          <div className="rounded-3xl border border-amber-200 bg-amber-50 p-3">
            <div className="text-sm font-medium text-amber-900">Varningar</div>
            <div className="mt-1 text-2xl font-semibold text-slate-950">{readinessIssues.filter((issue) => issue.severity === 'warning').length}</div>
          </div>
          <div className="rounded-3xl border border-red-200 bg-red-50 p-3">
            <div className="text-sm font-medium text-red-800">Blockerare</div>
            <div className="mt-1 text-2xl font-semibold text-slate-950">{readinessIssues.filter((issue) => issue.severity === 'blocked').length}</div>
          </div>
        </section>

        {readinessIssues.length > 0 ? (
          <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-slate-950">Prisberäkningens status</h2>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {readinessIssues.map((issue) => (
                <div key={issue.code} className="rounded-2xl border border-amber-200 bg-white p-4 text-sm text-amber-900">
                  <div className="font-semibold text-slate-950">{issue.severity === 'blocked' ? 'Blockerare' : 'Varning'}</div>
                  <div className="mt-1">{issue.label}</div>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section className="space-y-4">
          <div className="rounded-3xl border border-slate-200 bg-white p-6 text-sm leading-6 text-slate-700 shadow-sm">
            <h2 className="text-lg font-semibold text-slate-950">Avgifter och påslag läggs på avtalet</h2>
            <p className="mt-1">En avgift faktureras bara om den finns i avtalets låsta pris. Lägg därför till avgifter och påslag på avtalsprodukten och publicera en ny version. Avtal som redan är ingångna ändras inte.</p>
            <Link href="/admin/contracts" className="mt-3 inline-block font-semibold text-emerald-800 underline">Öppna avtalsprodukter</Link>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-semibold text-slate-950">Äldre prisregler</h2>
              <p className="mt-1 text-sm text-slate-700">Reglerna visas som historik. De läggs aldrig på en faktura; avtalets låsta pris gäller.</p>
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-3 p-4 lg:grid-cols-2">
              {rules.length === 0 ? (
                <div className="rounded-2xl border border-dashed p-8 text-center text-sm text-slate-600 lg:col-span-2">Inga prismotorkomponenter finns ännu.</div>
              ) : rules.map((rule) => (
                <article key={rule.id} className="min-w-0 break-words rounded-2xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${componentTone(rule.component_type)}`}>{rule.component_type}</span>
                    <span className={`rounded-full px-3 py-1 text-xs font-semibold ${rule.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{rule.is_active ? 'Aktiv' : 'Inaktiv'}</span>
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-slate-950">{rule.component_label}</h3>
                  <div className="mt-2 grid gap-1 text-xs text-slate-600">
                    <div>Kod: <span className="font-medium text-slate-900">{rule.component_code}</span></div>
                    <div>Värde: <span className="font-medium text-slate-900">{rule.value_amount ?? '—'} {displayPricingUnit(normalizePricingUnit({ unit: rule.calculation_unit, componentType: rule.component_type }))}</span></div>
                    <div>Gäller: <span className="font-medium text-slate-900">{rule.applies_to}</span></div>
                    <div>Giltig: <span className="font-medium text-slate-900">{rule.valid_from ?? 'nu'} → {rule.valid_to ?? 'tills vidare'}</span></div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
