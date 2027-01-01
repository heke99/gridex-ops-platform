import { formatSwedishTime } from '@/lib/time/swedishTime'
import Link from 'next/link'
import { getCompanyStatusCopy, normalizeCompanyStatus } from '@/lib/tenant/governance'

import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { CANONICAL_LEGAL_MODULES, canonicalLegalModuleLabel } from '@/lib/legal/canonicalModules'
import {
  LEGAL_TEMPLATE_PLACEHOLDERS,
  legalTemplatePlaceholderValues,
  listLegalTemplateCompanies,
  listPlatformLegalTemplates,
  renderTenantLegalTemplate,
  type LegalTemplateCompany,
  type PlatformLegalTemplate,
} from '@/lib/legal/platformLegalTemplates'
import {
  archivePlatformLegalTemplateAction,
  copyPublishedTemplatesToTenantsAction,
  createPlatformLegalTemplateAction,
  publishPlatformLegalTemplateAction,
  updateDraftPlatformLegalTemplateAction,
} from './actions'

export const dynamic = 'force-dynamic'

type ActionSearchParams = Record<string, string | string[] | undefined>

function firstSearchValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

function formatDate(value: string | null | undefined) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return formatSwedishTime(date)
}

function ActionBanner({ success, error }: { success?: string; error?: string }) {
  if (!success && !error) return null
  return (
    <div className={success ? 'rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-bold text-emerald-900' : 'rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-bold text-red-900'}>
      {success ?? error}
    </div>
  )
}

function companyLabel(status: string | null | undefined) {
  if (!status) return '—'
  if (status === 'onboarding') return 'Under uppstart'
  if (status !== 'inactive' && normalizeCompanyStatus(status) !== status) return status
  return getCompanyStatusCopy(status).label
}

function StatusBadge({ status }: { status: string }) {
  const tone = status === 'published'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
    : status === 'draft'
      ? 'border-amber-200 bg-amber-50 text-amber-900'
      : 'border-slate-200 bg-slate-50 text-slate-700'
  return <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-black ${tone}`}>{status === 'published' ? 'Publicerad' : status === 'draft' ? 'Utkast' : status === 'archived' ? 'Arkiverad' : status}</span>
}

function TemplateStats({ templates }: { templates: PlatformLegalTemplate[] }) {
  const publishedByType = new Set(templates.filter((template) => template.status === 'published').map((template) => template.type))
  const missing = CANONICAL_LEGAL_MODULES.filter((type) => !publishedByType.has(type))
  const drafts = templates.filter((template) => template.status === 'draft').length
  return (
    <section className="grid gap-4 sm:grid-cols-4">
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">Alla mallar</p>
        <p className="mt-2 text-3xl font-black text-slate-950">{templates.length}</p>
      </div>
      <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-5 shadow-sm">
        <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-700">Publicerade mallar</p>
        <p className="mt-2 text-3xl font-black text-emerald-950">{publishedByType.size}/{CANONICAL_LEGAL_MODULES.length}</p>
      </div>
      <div className="rounded-3xl border border-amber-200 bg-amber-50 p-5 shadow-sm">
        <p className="text-xs font-black uppercase tracking-[0.18em] text-amber-700">Utkast</p>
        <p className="mt-2 text-3xl font-black text-amber-950">{drafts}</p>
      </div>
      <div className={missing.length === 0 ? 'rounded-3xl border border-emerald-200 bg-emerald-50 p-5 shadow-sm' : 'rounded-3xl border border-red-200 bg-red-50 p-5 shadow-sm'}>
        <p className={missing.length === 0 ? 'text-xs font-black uppercase tracking-[0.18em] text-emerald-700' : 'text-xs font-black uppercase tracking-[0.18em] text-red-700'}>Mallar som saknas</p>
        <p className={missing.length === 0 ? 'mt-2 text-sm font-black text-emerald-950' : 'mt-2 text-sm font-black text-red-950'}>{missing.length === 0 ? 'Inga' : missing.map(canonicalLegalModuleLabel).join(', ')}</p>
      </div>
    </section>
  )
}

function CreateTemplateForm() {
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">Skapa mall</p>
          <h2 className="mt-2 text-xl font-black text-slate-950">Ny juridisk mall</h2>
          <p className="mt-2 max-w-3xl text-sm font-semibold leading-6 text-slate-700">
            En publicerad mall är låst. Använd till exempel {'{{company_name}}'} och {'{{org_number}}'} så fylls bolagets namn och organisationsnummer i automatiskt.
          </p>
        </div>
        <Link href="/admin/platform/legal-readiness" className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-black text-slate-700 hover:bg-slate-100">
          Kontrollera juridiska underlag
        </Link>
      </div>

      <form action={createPlatformLegalTemplateAction} className="mt-5 grid gap-4 md:grid-cols-2">
        <label className="grid gap-1 text-sm font-bold text-slate-800">
          Malltyp
          <select name="type" className="rounded-2xl border border-slate-300 bg-white px-4 py-3" required>
            {CANONICAL_LEGAL_MODULES.map((type) => <option key={type} value={type}>{canonicalLegalModuleLabel(type)}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-bold text-slate-800">
          Version
          <input name="version" placeholder="gridex-standard-2026-07" className="rounded-2xl border border-slate-300 bg-white px-4 py-3" required />
        </label>
        <label className="grid gap-1 text-sm font-bold text-slate-800 md:col-span-2">
          Rubrik
          <input name="title" placeholder="Fullmakt för {{brand_name}}" className="rounded-2xl border border-slate-300 bg-white px-4 py-3" required />
        </label>
        <label className="grid gap-1 text-sm font-bold text-slate-800 md:col-span-2">
          Malltext
          <textarea name="body" rows={8} placeholder="{{company_name}}, org.nr {{org_number}}, har rätt att …" className="rounded-2xl border border-slate-300 bg-white px-4 py-3" required />
        </label>
        <label className="flex items-center gap-2 text-sm font-bold text-slate-800">
          <input type="checkbox" name="publish_now" /> Publicera direkt
        </label>
        <div className="md:col-span-2">
          <button className="rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-black text-white hover:bg-slate-800">Skapa mall</button>
        </div>
      </form>
    </section>
  )
}

function PlaceholdersCard({ previewCompany }: { previewCompany: LegalTemplateCompany | null }) {
  const values = previewCompany ? legalTemplatePlaceholderValues(previewCompany) : null
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">Bolagsuppgifter</p>
      <h2 className="mt-2 text-xl font-black text-slate-950">Fält du kan använda i mallen</h2>
      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {LEGAL_TEMPLATE_PLACEHOLDERS.map((placeholder) => (
          <div key={placeholder} className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <code className="text-xs font-black text-slate-900">{'{{'}{placeholder}{'}}'}</code>
            {values ? <p className="mt-1 truncate text-xs font-semibold text-slate-600">{values[placeholder] || 'saknas för bolaget i förhandsvisningen'}</p> : null}
          </div>
        ))}
      </div>
    </section>
  )
}

function BulkCopyForm({ companies }: { companies: LegalTemplateCompany[] }) {
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">Kontroll av bolagens mallar</p>
      <h2 className="mt-2 text-xl font-black text-slate-950">Kontrollera mallarna för valda bolag</h2>
      <p className="mt-2 max-w-3xl text-sm font-semibold leading-6 text-slate-700">
        Kontrollen visar om bolagen kan använda alla publicerade mallar. Inga kopior skapas. Dokumenten med bolagets uppgifter låses när avtalsversionen publiceras.
      </p>

      <form action={copyPublishedTemplatesToTenantsAction} className="mt-5 grid gap-4">
        <div className="grid gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <label className="flex items-center gap-2 text-sm font-black text-slate-800">
            <input type="checkbox" name="all_companies" /> Välj alla bolag i listan
          </label>
          <label className="flex items-center gap-2 text-sm font-black text-slate-800">
            <input type="checkbox" name="only_missing" defaultChecked /> Kontrollera bara de gemensamma mallarna
          </label>
          <label className="flex items-center gap-2 text-sm font-black text-slate-800">
            <input type="checkbox" name="publish_now" defaultChecked /> Använd publicerade versioner
          </label>
        </div>

        <div className="max-h-72 overflow-y-auto rounded-2xl border border-slate-200">
          <table className="min-w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase tracking-[0.14em] text-slate-500">
              <tr><th className="px-4 py-3">Välj</th><th className="px-4 py-3">Bolag</th><th className="px-4 py-3">Org.nr</th><th className="px-4 py-3">Mejladress till supporten</th><th className="px-4 py-3">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {companies.map((company) => (
                <tr key={company.id}>
                  <td className="px-4 py-3"><input type="checkbox" name="company_ids" value={company.id} aria-label={`Välj ${company.name ?? "bolaget"}`} /></td>
                  <td className="px-4 py-3 font-bold text-slate-900">{company.name ?? company.id}</td>
                  <td className="px-4 py-3 text-slate-700">{company.org_number ?? '—'}</td>
                  <td className="px-4 py-3 text-slate-700">{company.support_email ?? company.primary_contact_email ?? '—'}</td>
                  <td className="px-4 py-3 text-slate-700">{companyLabel(company.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div>
          <button className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-black text-white hover:bg-emerald-800">Kontrollera mallar</button>
        </div>
      </form>
    </section>
  )
}

function TemplatePreview({ template, company }: { template: PlatformLegalTemplate; company: LegalTemplateCompany | null }) {
  if (!company) return null
  const rendered = renderTenantLegalTemplate(template, company)
  return (
    <details className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <summary className="cursor-pointer text-sm font-black text-slate-900">Förhandsvisning för {company.name ?? 'bolaget'}</summary>
      <div className="mt-3 grid gap-3 text-sm">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.14em] text-slate-500">Rubrik</p>
          <p className="mt-1 font-bold text-slate-900">{rendered.title}</p>
        </div>
        <div>
          <p className="text-xs font-black uppercase tracking-[0.14em] text-slate-500">Malltext</p>
          <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap rounded-xl bg-white p-3 text-xs font-semibold leading-5 text-slate-700">{rendered.body}</pre>
        </div>
        {rendered.missingPlaceholders.length > 0 ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-black text-amber-900">Bolaget saknar uppgifter för {rendered.missingPlaceholders.join(', ')}</p>
        ) : null}
      </div>
    </details>
  )
}

function TemplateCard({ template, previewCompany }: { template: PlatformLegalTemplate; previewCompany: LegalTemplateCompany | null }) {
  const canEdit = template.status === 'draft'
  return (
    <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">{canonicalLegalModuleLabel(template.type)}</p>
            <StatusBadge status={template.status} />
          </div>
          <h3 className="mt-2 text-lg font-black text-slate-950">{template.title}</h3>
          <p className="mt-1 text-sm font-semibold text-slate-600">Version {template.version} · Publicerad {formatDate(template.published_at)} · Uppdaterad {formatDate(template.updated_at)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {template.status !== 'published' ? (
            <form action={publishPlatformLegalTemplateAction}>
              <input type="hidden" name="id" value={template.id} />
              <button className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-black text-emerald-800 hover:bg-emerald-100">Publicera</button>
            </form>
          ) : null}
          {template.status === 'draft' ? (
            <form action={archivePlatformLegalTemplateAction}>
              <input type="hidden" name="id" value={template.id} />
              <button className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-black text-slate-700 hover:bg-slate-100">Arkivera</button>
            </form>
          ) : null}
        </div>
      </div>

      {canEdit ? (
        <form action={updateDraftPlatformLegalTemplateAction} className="mt-5 grid gap-3">
          <input type="hidden" name="id" value={template.id} />
          <label className="grid gap-1 text-sm font-bold text-slate-800">
            Rubrik
            <input name="title" defaultValue={template.title} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" required />
          </label>
          <label className="grid gap-1 text-sm font-bold text-slate-800">
            Malltext
            <textarea name="body" defaultValue={template.body} rows={8} className="rounded-2xl border border-slate-300 bg-white px-4 py-3" required />
          </label>
          <div>
            <button className="rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-black text-white hover:bg-slate-800">Spara utkast</button>
          </div>
        </form>
      ) : (
        <pre className="mt-5 max-h-72 overflow-auto whitespace-pre-wrap rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs font-semibold leading-5 text-slate-700">{template.body}</pre>
      )}

      <div className="mt-4">
        <TemplatePreview template={template} company={previewCompany} />
      </div>
    </article>
  )
}

export default async function PlatformLegalTemplatesPage({ searchParams }: { searchParams?: Promise<ActionSearchParams> }) {
  const admin = await requirePlatformAdminAccess()
  const params = searchParams ? await searchParams : {}
  const success = firstSearchValue(params.success)
  const error = firstSearchValue(params.error)

  const [templates, companies] = await Promise.all([
    listPlatformLegalTemplates(),
    listLegalTemplateCompanies(500),
  ])
  const previewCompany = companies.find((company) => company.org_number || company.support_email) ?? companies[0] ?? null
  const publishedTemplates = templates.filter((template) => template.status === 'published')
  const draftTemplates = templates.filter((template) => template.status === 'draft')
  const archivedTemplates = templates.filter((template) => template.status === 'archived')

  return (
    <div className="min-h-screen">
      <AdminHeader
        title="Gemensamma juridiska mallar"
        subtitle="Skapa och publicera mallar, förhandsgranska dem med bolagets uppgifter och kontrollera vilka mallar som saknas."
        userEmail={admin.email}
        workspaceMode="platform"
      />
      <div className="space-y-6 p-4 sm:p-6 xl:p-8">
        <ActionBanner success={success} error={error} />
        <TemplateStats templates={templates} />
        <CreateTemplateForm />
        <PlaceholdersCard previewCompany={previewCompany} />
        <BulkCopyForm companies={companies} />

        <section className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">Publicerad</p>
              <h2 className="mt-2 text-xl font-black text-slate-950">Gällande mallar</h2>
            </div>
            <p className="text-sm font-bold text-slate-600">Varje malltyp behöver minst en publicerad version.</p>
          </div>
          {publishedTemplates.length === 0 ? <p className="rounded-3xl border border-amber-200 bg-amber-50 p-5 text-sm font-bold text-amber-900">Det finns inga publicerade mallar.</p> : null}
          {publishedTemplates.map((template) => <TemplateCard key={template.id} template={template} previewCompany={previewCompany} />)}
        </section>

        <section className="space-y-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">Utkast</p>
            <h2 className="mt-2 text-xl font-black text-slate-950">Utkast som du kan ändra</h2>
          </div>
          {draftTemplates.length === 0 ? <p className="rounded-3xl border border-slate-200 bg-white p-5 text-sm font-bold text-slate-600">Det finns inga utkast.</p> : null}
          {draftTemplates.map((template) => <TemplateCard key={template.id} template={template} previewCompany={previewCompany} />)}
        </section>

        <section className="space-y-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">Arkiv</p>
            <h2 className="mt-2 text-xl font-black text-slate-950">Arkiverade mallar</h2>
          </div>
          {archivedTemplates.length === 0 ? <p className="rounded-3xl border border-slate-200 bg-white p-5 text-sm font-bold text-slate-600">Det finns inga arkiverade mallar.</p> : null}
          {archivedTemplates.map((template) => <TemplateCard key={template.id} template={template} previewCompany={previewCompany} />)}
        </section>
      </div>
    </div>
  )
}
