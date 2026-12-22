import Link from 'next/link'
import { notFound } from 'next/navigation'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { CANONICAL_LEGAL_MODULES, canonicalLegalModuleLabel } from '@/lib/legal/canonicalModules'
import { loadLegalTemplateCompany } from '@/lib/legal/platformLegalTemplates'
import { buildPublicLegalPath, resolvePublicCompanySlug } from '@/lib/legal/publicLegalDocuments'
import { LEGAL_CHOICES, LEGAL_CHOICE_LABELS, RENDERED_LEGAL_FIELDS, loadCompanyLegalChoices, type CompanyLegalChoice } from '@/lib/legal/tenantLegalChoices'
import { isWithdrawalTextModule, WITHDRAWAL_STANDARD_REQUIRED, withdrawalProblemMessage } from '@/lib/legal/withdrawalText'
import { formatAdminDateTime } from '@/lib/ui/format'
import { applyLegalChoiceAction, saveLegalOriginalAction } from './actions'
import { LegalChoiceForm, LegalOriginalForm } from './LegalChoiceForms'

export const dynamic = 'force-dynamic'

const CARD = 'rounded-3xl border border-slate-200 bg-white p-6 shadow-sm'
const CUSTOMER_TYPE: Record<string, string> = { private: 'privatpersoner', business: 'företag', both: 'alla kunder' }

/** The newest row per contract part, product and customer type; older rows are history. */
function currentChoices(choices: CompanyLegalChoice[]): CompanyLegalChoice[] {
  const seen = new Set<string>()
  return [...choices]
    .sort((a, b) => b.valid_from.localeCompare(a.valid_from) || b.created_at.localeCompare(a.created_at))
    .filter((row) => {
      // A later start stays visible next to the row that applies until then.
      if (Date.parse(row.valid_from) > Date.now()) return true
      const key = [row.module_key, row.contract_product_id, row.customer_type].join('|')
      return seen.has(key) ? false : Boolean(seen.add(key))
    })
}

export default async function CompanyLegalChoicesPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePlatformAdminAccess()
  const { id } = await params
  const company = await loadLegalTemplateCompany(id)
  if (!company) notFound()
  const data = await loadCompanyLegalChoices(id)
  const slug = resolvePublicCompanySlug({ slug: company.slug, company_slug: company.slug })
  const products = new Map(data.products.map((product) => [product.id, product.name]))
  const texts = new Map(data.texts.map((row) => [row.id, row]))
  const modules = CANONICAL_LEGAL_MODULES.map((value) => ({ value, label: canonicalLegalModuleLabel(value) }))
  const choices = currentChoices(data.choices)
  const offerName = (offer: (typeof data.offers)[number]) =>
    `${offer.offer_name ?? 'Erbjudande utan namn'} (${offer.offer_kind === 'website' ? 'webben' : 'säljare'}, ${CUSTOMER_TYPE[offer.customer_type] ?? 'alla kunder'})`

  return (
    <div className="min-h-screen">
      <AdminHeader title={`Villkor · ${company.name ?? 'Bolag'}`} userEmail={admin.email} workspaceMode="platform"
        subtitle="Välj vilken text som gäller per avtalsdel och produkt. Inget ändras i publicerade erbjudanden eller tecknade avtal." />
      <div className="space-y-6 p-4 sm:p-6 xl:p-8">
        <Link href={`/admin/companies/${id}`} className="text-sm font-black text-slate-700 underline">Till bolaget</Link>

        <section className={CARD}>
          <h2 className="text-lg font-black text-slate-950">Det här gäller nu</h2>
          <p className="mt-1 text-sm text-slate-600">Avtalsdelar utan val använder bolagets senast publicerade text om den finns, annars standardtexten. Ett val för en produkt går före ett val för alla.</p>
          {choices.length === 0 ? <p className="mt-3 text-sm font-semibold text-slate-700">Bolaget har inga egna val.</p> : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {choices.map((row) => {
                const text = row.tenant_legal_override_id ? texts.get(row.tenant_legal_override_id) : null
                return (
                  <li key={row.id} className="py-2">
                    <span className="font-black">{canonicalLegalModuleLabel(row.module_key)}</span>: {LEGAL_CHOICE_LABELS[row.choice]}
                    {text ? ` – ${text.title}, version ${text.version_label ?? 'utan namn'}` : ''}
                    {' · '}{row.contract_product_id ? products.get(row.contract_product_id) ?? 'en arkiverad produkt' : 'alla produkter'}
                    {row.customer_type ? ` · ${CUSTOMER_TYPE[row.customer_type]}` : ''}
                    {' · från '}{formatAdminDateTime(row.valid_from, '—')}
                    {row.choice === 'own_replacement' && isWithdrawalTextModule(row.module_key)
                      ? <span className="mt-1 block font-semibold text-red-800">{WITHDRAWAL_STANDARD_REQUIRED}</span> : null}
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section className={CARD}>
          <h2 className="text-lg font-black text-slate-950">Publicerade erbjudanden</h2>
          <p className="mt-1 text-sm text-slate-600">Dela den färdiga texten härifrån. Den är exakt den som kunden får.</p>
          {data.offers.length === 0 ? <p className="mt-3 text-sm font-semibold text-slate-700">Bolaget har inga publicerade erbjudanden.</p> : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {data.offers.map((offer) => {
                const problem = withdrawalProblemMessage(offer.withdrawal_problem)
                const path = slug ? buildPublicLegalPath(slug, 'agreement', offer.legal_bundle_version_id) : null
                return (
                  <li key={`${offer.offer_kind}-${offer.offer_id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                    <span className="font-black">{offerName(offer)}</span>
                    {offer.outdated_modules.length > 0
                      ? <span className="text-amber-900">Måste publiceras om: {offer.outdated_modules.map(canonicalLegalModuleLabel).join(', ')}</span>
                      : <span className="text-emerald-800">Har den text som gäller</span>}
                    {path ? <Link href={path} target="_blank" className="underline">Visa färdiga villkor</Link> : null}
                    {problem ? <span className="w-full font-semibold text-red-800">{problem}</span> : null}
                  </li>
                )
              })}
            </ul>
          )}
          <Link href="/admin/contracts" className="mt-3 inline-block text-sm font-black text-slate-700 underline">Till avtal och erbjudanden</Link>
        </section>

        <section className={CARD}>
          <h2 className="text-lg font-black text-slate-950">Spara bolagets original</h2>
          <p className="mt-1 text-sm text-slate-600">Originalet sparas oförändrat med avsändare, datum och kontrollsumma. Ingen kundunderskrift eller fullmakt skapas.</p>
          <LegalOriginalForm action={saveLegalOriginalAction.bind(null, id)} modules={modules} />
          {data.originals.length > 0 ? (
            <ul className="mt-4 divide-y divide-slate-100 text-sm">
              {data.originals.map((row) => (
                <li key={row.id} className="py-2">
                  <a className="font-black underline" href={`/admin/companies/${id}/villkor/original/${row.id}`}>{row.file_name}</a>
                  {' · '}{canonicalLegalModuleLabel(row.module_key)} · från {row.sender} · mottaget {row.received_on} · {row.mandate}
                  <span className="block break-all text-xs text-slate-500">Kontrollsumma {row.content_sha256}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className={CARD}>
          <h2 className="text-lg font-black text-slate-950">Välj text</h2>
          <p className="mt-1 text-sm text-slate-600">Vill bolaget tillbaka till standard väljer du Standardtext. Den tidigare texten finns kvar i historiken.</p>
          <LegalChoiceForm action={applyLegalChoiceAction.bind(null, id)} companyName={company.name ?? 'bolaget'} modules={modules}
            choices={LEGAL_CHOICES.map((value) => ({ value, label: LEGAL_CHOICE_LABELS[value] }))}
            products={data.products} templates={data.templates}
            originals={data.originals.map(({ id: originalId, module_key, file_name, received_on }) => ({ id: originalId, module_key, file_name, received_on }))}
            offers={data.offers.map((offer) => ({ offer_id: offer.offer_id, name: offerName(offer), contract_product_id: offer.contract_product_id, customer_type: offer.customer_type, required_modules: offer.required_modules }))}
            knownFields={RENDERED_LEGAL_FIELDS} />
        </section>
      </div>
    </div>
  )
}
