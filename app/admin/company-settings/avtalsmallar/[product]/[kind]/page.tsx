import Link from 'next/link'
import { notFound } from 'next/navigation'
import AdminHeader from '@/components/admin/AdminHeader'
import ContractDocumentSettingsForm from '@/components/admin/contract-templates/ContractDocumentSettingsForm'
import ContractTemplateEditor, {
  type ContractTemplateEditorIssue,
  type ContractTemplateEditorPreview,
} from '@/components/admin/contract-templates/ContractTemplateEditor'
import ContractTemplateHelp from '@/components/admin/contract-templates/ContractTemplateHelp'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import {
  ContractDocumentTemplateError,
  isContractDocumentTemplateOwner,
  listContractDocumentTemplates,
  loadContractDocumentTemplateVersion,
  type ContractDocumentTemplateSummary,
  type ContractDocumentTemplateVersion,
  type ContractDocumentTemplateVersionSummary,
} from '@/lib/contract-documents/db'
import {
  CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS,
  CONTRACT_DOCUMENT_PRODUCT_LABELS,
  isContractDocumentCustomerKind,
  isContractDocumentProductKey,
} from '@/lib/contract-documents/registry'
import { NEWLY_WRITTEN_STARTER_PRODUCTS } from '@/lib/contract-documents/starterTemplates'
import { publishedTemplateErrorCount } from '@/lib/contract-documents/publishedStatus'
import { validateContractTemplate } from '@/lib/contract-documents/validate'
import {
  CONTRACT_TEMPLATE_ACCESS_MESSAGES,
  CONTRACT_TEMPLATE_LIST_PATH,
  CONTRACT_TEMPLATE_PAGE_KEY,
  contractTemplateEditorPath,
} from '@/lib/contract-template-editor/access'
import {
  loadContractDocumentCompanySettingsView,
  type ContractDocumentCompanySettingsView,
} from '@/lib/contract-template-editor/companySettings'
import { CONTRACT_TEMPLATE_VERSION_STATUS_LABELS, swedishDateTimeOf } from '@/lib/contract-template-editor/overview'
import { renderContractTemplateHtmlPreview } from '@/lib/contract-template-editor/preview'
import {
  CONTRACT_TEMPLATE_SAMPLE_CUSTOMER_LABELS,
  contractTemplateSampleCustomers,
  defaultContractTemplateSampleToggles,
} from '@/lib/contract-template-editor/sampleValues'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { listCompanyUsersForGovernance } from '@/lib/tenant/governance'
import { isUuid } from '@/lib/validation/uuid'
import LegalSectionHelp from '../../LegalSectionHelp'
import OutdatedTemplateNotice from '../../OutdatedTemplateNotice'

export const dynamic = 'force-dynamic'

const PREVIEW_PDF_PATH = '/api/admin/avtalsmallar/preview'

type PageProps = {
  params: Promise<{ product: string; kind: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

function single(value: string | string[] | undefined): string | null {
  const item = Array.isArray(value) ? value[0] : value
  return typeof item === 'string' && item.trim() ? item.trim() : null
}

function plainIssues(issues: readonly { code: string; message: string; line?: number; key?: string }[]): ContractTemplateEditorIssue[] {
  return issues.map(({ code, message, line, key }) => ({ code, message, ...(line ? { line } : {}), ...(key ? { key } : {}) }))
}

/** Names of the company's members who saved or published a version; empty when they cannot be read. */
async function actorNames(companyId: string, versions: readonly ContractDocumentTemplateVersionSummary[]): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  const wanted = new Set(versions.flatMap((version) => [version.publishedBy, version.updatedBy, version.createdBy]).filter(Boolean))
  if (wanted.size === 0) return names
  try {
    for (const member of await listCompanyUsersForGovernance(companyId)) {
      if (wanted.has(member.userId)) names.set(member.userId, member.fullName || member.email || 'Bolagets ägare')
    }
  } catch {
    // The history still shows dates and hashes; the names are a convenience.
  }
  return names
}

function actorOf(version: ContractDocumentTemplateVersionSummary, names: Map<string, string>): string {
  const id = version.status === 'draft' ? version.updatedBy ?? version.createdBy : version.publishedBy ?? version.createdBy
  if (!id) return '–'
  return names.get(id) ?? 'Okänd användare'
}

function actionOf(version: ContractDocumentTemplateVersionSummary): string {
  if (version.status === 'draft') {
    const date = swedishDateTimeOf(version.updatedAt ?? version.createdAt)
    return date ? `Sparad ${date}` : 'Sparad'
  }
  const date = swedishDateTimeOf(version.publishedAt)
  const base = date ? `Publicerad ${date}` : 'Publicerad'
  if (version.status !== 'superseded') return base
  const replaced = swedishDateTimeOf(version.supersededAt)
  return replaced ? `${base}, ersatt ${replaced}` : base
}

/**
 * The editor of one contract template (product and customer kind) for the
 * selected company. Everyone with access to the company settings reads the
 * text, the preview and the version history; only the company's active owner
 * saves drafts and publishes. `?version=<id>` shows one of the template's own
 * versions read-only.
 */
export default async function ContractTemplateEditorPage({ params, searchParams }: PageProps) {
  const context = await requireAdminPageKeyAccess(CONTRACT_TEMPLATE_PAGE_KEY)
  const { product, kind } = await params
  if (!isContractDocumentProductKey(product) || !isContractDocumentCustomerKind(kind)) notFound()
  const query = await searchParams
  const requestedVersionId = single(query.version)
  const publishedNotice = Number.parseInt(single(query.publicerad) ?? '', 10)

  const productLabel = CONTRACT_DOCUMENT_PRODUCT_LABELS[product]
  const kindLabel = CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS[kind]
  const editorPath = contractTemplateEditorPath(product, kind)
  const scope = await resolveAdminSelectedCompanyReadScope(context, { allowMissing: true })
  const companyId = scope.companyId

  let summary: ContractDocumentTemplateSummary | null = null
  let isOwner = false
  let shown: ContractDocumentTemplateVersion | null = null
  let names = new Map<string, string>()
  let settings: ContractDocumentCompanySettingsView | null = null
  let publishedOutdated = false
  let loadError: string | null = null
  let versionError: string | null = null
  if (companyId) {
    try {
      const [templates, owner, settingsView] = await Promise.all([
        listContractDocumentTemplates(companyId),
        isContractDocumentTemplateOwner(companyId, context.userId),
        // The settings section is optional: the template is shown even if it cannot be read.
        loadContractDocumentCompanySettingsView(companyId, { productKey: product, customerKind: kind }).catch(() => null),
      ])
      isOwner = owner
      settings = settingsView
      summary = templates.find((template) => template.productKey === product && template.customerKind === kind) ?? null
      const versions = summary?.versions ?? []
      let shownId: string | null = null
      if (requestedVersionId) {
        // Only one of this template's own versions; any other id (or another company's) is not shown.
        if (isUuid(requestedVersionId) && versions.some((version) => version.versionId === requestedVersionId)) shownId = requestedVersionId
        else versionError = 'Versionen finns inte hos bolaget. Den senaste texten visas i stället.'
      }
      shownId ??= summary?.draft?.versionId ?? summary?.published?.versionId ?? null
      const [version, actors, publishedErrors] = await Promise.all([
        shownId ? loadContractDocumentTemplateVersion(companyId, shownId) : Promise.resolve(null),
        actorNames(companyId, versions),
        summary?.published ? publishedTemplateErrorCount(companyId, summary.published.versionId) : Promise.resolve(null),
      ])
      shown = version && version.companyId === companyId && version.productKey === product && version.customerKind === kind ? version : null
      names = actors
      publishedOutdated = Boolean(publishedErrors)
    } catch (error) {
      loadError = error instanceof ContractDocumentTemplateError ? error.message : 'Avtalsmallen kunde inte läsas.'
    }
  }

  const draft = summary?.draft ?? null
  const viewingOldVersion = Boolean(shown && draft && shown.versionId !== draft.versionId) || Boolean(shown && !draft && shown.status !== 'published')
  const viewingPublishedWithoutDraft = Boolean(shown && !draft && shown.status === 'published')
  const canEdit = isOwner && !viewingOldVersion
  const readOnlyReason = !isOwner
    ? scope.isPlatformAdmin
      ? 'Du ser mallen som plattformsadministratör i läsläge. Bara bolagets ägare kan ändra och publicera avtalsmallar.'
      : CONTRACT_TEMPLATE_ACCESS_MESSAGES.ownerRequired
    : viewingOldVersion
      ? 'Du ser en äldre version i läsläge. Öppna mallen utan vald version för att ändra utkastet.'
      : null

  const sourceText = shown?.sourceText ?? ''
  const defaultToggles = defaultContractTemplateSampleToggles(product, kind)
  const validation = sourceText ? validateContractTemplate({ sourceText, productKey: product, customerKind: kind }) : null
  let initialPreview: ContractTemplateEditorPreview | null = null
  if (sourceText) {
    const preview = renderContractTemplateHtmlPreview({ sourceText, productKey: product, customerKind: kind, toggles: defaultToggles, now: new Date(), versionId: shown?.versionId })
    initialPreview = preview.ok
      ? { html: preview.html, message: null, errors: [], notes: preview.notes }
      : {
          html: null,
          message: preview.reason === 'invalid'
            ? 'Förhandsvisningen visas när mallen inte har några fel. Rätta felen i malltexten.'
            : 'Mallen kunde inte fyllas i med exempeluppgifterna.',
          errors: plainIssues(preview.errors),
          notes: preview.notes,
        }
  }

  const published = summary?.published ?? null
  const showPublishedNotice = Number.isInteger(publishedNotice) && published?.versionNumber === publishedNotice && !requestedVersionId
  const versions = summary?.versions ?? []

  return (
    <div className="min-h-screen">
      <AdminHeader
        title={`Avtalsmall: ${productLabel}, ${kindLabel.toLowerCase()}`}
        subtitle="Skriv avtalstexten med fält, villkor och kryssrutor. Fälten fylls i automatiskt när avtalet skickas till kunden."
        userEmail={context.email}
      />
      <div className="min-w-0 space-y-4 p-4 lg:p-6">
        <Link href={CONTRACT_TEMPLATE_LIST_PATH} className="text-sm font-semibold text-emerald-800 hover:underline">
          ← Alla avtalsmallar
        </Link>
        {!companyId ? (
          <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800 shadow-sm">
            Kontot saknar aktiv bolagskoppling. Välj ett bolag innan avtalsmallen kan visas.
          </section>
        ) : loadError ? (
          <section role="alert" className="rounded-3xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900 shadow-sm">{loadError}</section>
        ) : (
          <>
            {showPublishedNotice ? (
              <p role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900" data-testid="contract-template-published">
                Version {published?.versionNumber} är publicerad och låst. Nästa ändring sparas som ett nytt utkast.
              </p>
            ) : null}
            {versionError ? (
              <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{versionError}</p>
            ) : null}
            <OutdatedTemplateNotice canEdit={isOwner}
              templates={publishedOutdated ? [`${productLabel}, ${kindLabel.toLowerCase()}, version ${published?.versionNumber}`] : []} />
            {viewingPublishedWithoutDraft && canEdit ? (
              <p className="rounded-2xl border border-slate-200 bg-white p-3 text-sm text-slate-700">
                Rutan visar den publicerade versionen {shown?.versionNumber}. Den ändras aldrig; när du sparar blir texten ett nytt utkast.
              </p>
            ) : null}
            <ContractTemplateEditor
              key={`${shown?.versionId ?? 'tom'}:${published?.versionId ?? 'opublicerad'}`}
              productKey={product}
              customerKind={kind}
              productLabel={productLabel}
              kindLabel={kindLabel}
              canEdit={canEdit}
              readOnlyReason={readOnlyReason}
              initialTitle={shown?.title ?? summary?.title ?? ''}
              initialSourceText={sourceText}
              draft={canEdit && draft && shown?.versionId === draft.versionId
                ? { versionId: draft.versionId, versionNumber: draft.versionNumber, bodySha256: draft.bodySha256 }
                : null}
              shownVersion={shown
                ? { versionId: shown.versionId, versionNumber: shown.versionNumber, statusLabel: CONTRACT_TEMPLATE_VERSION_STATUS_LABELS[shown.status] }
                : null}
              initialErrors={validation ? plainIssues(validation.errors) : []}
              initialPreview={initialPreview}
              newlyWrittenStarter={NEWLY_WRITTEN_STARTER_PRODUCTS.includes(product)}
              sampleCustomers={contractTemplateSampleCustomers(kind).map((value) => ({ value, label: CONTRACT_TEMPLATE_SAMPLE_CUSTOMER_LABELS[value] }))}
              defaultToggles={defaultToggles}
              pdfPreviewPath={PREVIEW_PDF_PATH}
              editorPath={editorPath}
            />

            <section aria-labelledby="mallhistorik-rubrik" className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 id="mallhistorik-rubrik" className="text-lg font-semibold text-slate-950">Versionshistorik</h2>
              {versions.length === 0 ? (
                <p className="mt-2 text-sm text-slate-700">Mallen har inga sparade versioner ännu.</p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="min-w-full text-left text-sm text-slate-800" data-testid="contract-template-history">
                    <caption className="sr-only">Alla versioner av mallen, nyaste först</caption>
                    <thead>
                      <tr>
                        <th scope="col" className="border-b border-slate-200 py-2 pr-3">Version</th>
                        <th scope="col" className="border-b border-slate-200 py-2 pr-3">Status</th>
                        <th scope="col" className="border-b border-slate-200 py-2 pr-3">Händelse</th>
                        <th scope="col" className="border-b border-slate-200 py-2 pr-3">Av</th>
                        <th scope="col" className="border-b border-slate-200 py-2 pr-3">Kontrollsumma (SHA-256)</th>
                        <th scope="col" className="border-b border-slate-200 py-2"><span className="sr-only">Visa</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {versions.map((version) => {
                        const current = shown?.versionId === version.versionId
                        return (
                          <tr key={version.versionId} className="border-b border-slate-100 align-top" data-version-id={version.versionId}>
                            <th scope="row" className="py-2 pr-3 font-semibold tabular-nums">{version.versionNumber}</th>
                            <td className="py-2 pr-3">{CONTRACT_TEMPLATE_VERSION_STATUS_LABELS[version.status]}</td>
                            <td className="py-2 pr-3">{actionOf(version)}</td>
                            <td className="py-2 pr-3">{actorOf(version, names)}</td>
                            <td className="py-2 pr-3 font-mono text-xs" title={version.bodySha256} translate="no">{version.bodySha256.slice(0, 12)}</td>
                            <td className="py-2">
                              {current ? (
                                <span className="text-xs font-semibold text-slate-600">Visas</span>
                              ) : (
                                <Link href={`${editorPath}?version=${encodeURIComponent(version.versionId)}`}
                                  aria-label={`Visa version ${version.versionNumber}`}
                                  className="font-semibold text-emerald-800 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">
                                  Visa
                                </Link>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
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

            <LegalSectionHelp productKey={product} />
            <ContractTemplateHelp productKey={product} customerKind={kind} productLabel={productLabel} kindLabel={kindLabel} />
          </>
        )}
      </div>
    </div>
  )
}
