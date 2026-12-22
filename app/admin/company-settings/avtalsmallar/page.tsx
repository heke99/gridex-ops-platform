import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import ContractDocumentSettingsForm from '@/components/admin/contract-templates/ContractDocumentSettingsForm'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { ContractDocumentTemplateError, isContractDocumentTemplateOwner } from '@/lib/contract-documents/db'
import { publishedTemplateErrorCount } from '@/lib/contract-documents/publishedStatus'
import { CONTRACT_TEMPLATE_PAGE_KEY, contractTemplateEditorPath } from '@/lib/contract-template-editor/access'
import {
  loadContractDocumentCompanySettingsView,
  type ContractDocumentCompanySettingsView,
} from '@/lib/contract-template-editor/companySettings'
import {
  loadContractTemplateOverview,
  swedishDateOf,
  type ContractTemplateOverviewRow,
} from '@/lib/contract-template-editor/overview'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import OutdatedTemplateNotice from './OutdatedTemplateNotice'

export const dynamic = 'force-dynamic'

const STATUS_TONE: Record<ContractTemplateOverviewRow['status'], string> = {
  none: 'border-slate-300 bg-white text-slate-800',
  draft: 'border-amber-300 bg-amber-50 text-amber-950',
  published: 'border-emerald-300 bg-emerald-50 text-emerald-950',
  published_with_draft: 'border-emerald-300 bg-emerald-50 text-emerald-950',
}

function statusText(row: ContractTemplateOverviewRow): string {
  if (row.status === 'none') return 'Ingen mall'
  if (row.status === 'draft') return 'Utkast'
  return 'Publicerad'
}

function publishedText(row: ContractTemplateOverviewRow): string | null {
  if (!row.published) return null
  const date = swedishDateOf(row.published.publishedAt)
  return `Version ${row.published.versionNumber}${date ? `, publicerad ${date}` : ''}`
}

function draftText(row: ContractTemplateOverviewRow): { text: string; tone: string } | null {
  if (!row.draft) return null
  const base = `Utkast version ${row.draft.versionNumber}`
  if (row.draft.errorCount === null) return { text: `${base}: kunde inte kontrolleras`, tone: 'text-slate-700' }
  if (row.draft.errorCount === 0) return { text: `${base}: inga fel, kan publiceras`, tone: 'text-emerald-800' }
  return { text: `${base}: ${row.draft.errorCount === 1 ? '1 fel' : `${row.draft.errorCount} fel`} att rätta`, tone: 'text-rose-800' }
}

/**
 * Avtalsmallar (owner decisions 2026-12-20): the company's contract templates per product and
 * customer kind. Everyone with access to the company settings (page key company.settings) reads
 * them for the selected company; only the company's active owner edits and publishes.
 */
export default async function ContractTemplatesPage() {
  const context = await requireAdminPageKeyAccess(CONTRACT_TEMPLATE_PAGE_KEY)
  const scope = await resolveAdminSelectedCompanyReadScope(context, { allowMissing: true })
  const companyId = scope.companyId

  let rows: ContractTemplateOverviewRow[] = []
  let isOwner = false
  let outdated: string[] = []
  let loadError: string | null = null
  let settings: ContractDocumentCompanySettingsView | null = null
  if (companyId) {
    try {
      ;[rows, isOwner, settings] = await Promise.all([
        loadContractTemplateOverview(companyId),
        isContractDocumentTemplateOwner(companyId, context.userId),
        // The settings section is optional: the templates are shown even if it cannot be read.
        loadContractDocumentCompanySettingsView(companyId).catch(() => null),
      ])
      outdated = (await Promise.all(rows.map(async (row) =>
        row.published && (await publishedTemplateErrorCount(companyId, row.published.versionId))
          ? `${row.productLabel}, ${row.kindLabel.toLowerCase()}` : null))).filter((label) => label !== null)
    } catch (error) {
      loadError = error instanceof ContractDocumentTemplateError ? error.message : 'Avtalsmallarna kunde inte läsas.'
    }
  }

  return (
    <div className="min-h-screen">
      <AdminHeader
        title="Avtalsmallar"
        subtitle="Bolagets avtalstexter per produkt och kundslag. Fälten fylls i automatiskt när avtalet skickas."
        userEmail={context.email}
      />
      <div className="min-w-0 space-y-4 p-4 lg:p-6">
        <Link href="/admin/company-settings" className="text-sm font-semibold text-emerald-800 hover:underline">
          ← Tillbaka till bolagsinställningar
        </Link>
        {!companyId ? (
          <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800 shadow-sm">
            Kontot saknar aktiv bolagskoppling. Välj ett bolag innan avtalsmallarna kan visas.
          </section>
        ) : loadError ? (
          <section role="alert" className="rounded-3xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900 shadow-sm">{loadError}</section>
        ) : (
          <>
            <section aria-labelledby="avtalsmallar-behorighet" className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
              <h2 id="avtalsmallar-behorighet" className="text-base font-semibold text-slate-950">
                {isOwner ? 'Du är bolagets ägare och kan ändra och publicera mallarna' : 'Du kan läsa mallarna'}
              </h2>
              <p className="mt-1" data-testid="contract-templates-access">
                {isOwner
                  ? 'Ändringar sparas som utkast. En publicerad version låses; varje publicering loggas och blir en ny version.'
                  : scope.isPlatformAdmin
                    ? 'Du ser bolagets mallar som plattformsadministratör i läsläge. Bara bolagets ägare kan ändra och publicera avtalsmallar.'
                    : 'Bara bolagets ägare kan ändra och publicera avtalsmallar.'}
              </p>
              <p className="mt-1">
                Produkter utan publicerad mall använder tills vidare den vanliga avtalsbekräftelsen.
              </p>
            </section>
            <OutdatedTemplateNotice templates={outdated} canEdit={isOwner} />
            <section aria-labelledby="avtalsmallar-lista" className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 id="avtalsmallar-lista" className="text-lg font-semibold text-slate-950">Mallar</h2>
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-left text-sm text-slate-800">
                  <caption className="sr-only">Bolagets avtalsmallar per produkt och kundslag</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="border-b border-slate-200 py-2 pr-3">Produkt</th>
                      <th scope="col" className="border-b border-slate-200 py-2 pr-3">Kundslag</th>
                      <th scope="col" className="border-b border-slate-200 py-2 pr-3">Status</th>
                      <th scope="col" className="border-b border-slate-200 py-2 pr-3">Publicerad version</th>
                      <th scope="col" className="border-b border-slate-200 py-2 pr-3">Utkast</th>
                      <th scope="col" className="border-b border-slate-200 py-2"><span className="sr-only">Åtgärd</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const draft = draftText(row)
                      const label = `${row.productLabel}, ${row.kindLabel.toLowerCase()}`
                      return (
                        <tr key={`${row.productKey}.${row.customerKind}`} className="border-b border-slate-100 align-top"
                          data-template={`${row.productKey}.${row.customerKind}`}>
                          <th scope="row" className="py-2 pr-3 font-semibold">{row.productLabel}</th>
                          <td className="py-2 pr-3">{row.kindLabel}</td>
                          <td className="py-2 pr-3">
                            <span className={`inline-block rounded-full border px-2 py-0.5 text-xs font-bold ${STATUS_TONE[row.status]}`} data-status={row.status}>
                              {statusText(row)}
                            </span>
                          </td>
                          <td className="py-2 pr-3">{publishedText(row) ?? '–'}</td>
                          <td className={`py-2 pr-3 ${draft?.tone ?? ''}`}>{draft?.text ?? '–'}</td>
                          <td className="py-2">
                            <Link href={contractTemplateEditorPath(row.productKey, row.customerKind)} aria-label={`${isOwner ? 'Redigera' : 'Visa'} ${label}`}
                              className="font-semibold text-emerald-800 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">
                              {isOwner ? 'Redigera' : 'Visa'}
                            </Link>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
            {settings ? (
              <ContractDocumentSettingsForm
                canEdit={isOwner}
                readOnlyReason={isOwner ? null : scope.isPlatformAdmin
                  ? 'Du ser inställningarna som plattformsadministratör i läsläge. Bara bolagets ägare kan ändra avtalsinställningarna.'
                  : 'Bara bolagets ägare kan ändra avtalsinställningarna.'}
                initialValues={settings.values}
                uses={settings.uses}
                applicability={settings.applicability}
                companySettingsHref="/admin/company-settings"
              />
            ) : (
              <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">Avtalsinställningarna kunde inte läsas.</p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
