import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { readPoaRegister, type PoaRegisterFilters } from '@/lib/customers/poaRegister'
import { hasLegalPoaAcceptance } from '@/lib/customers/poaReadiness'
import { poaValidityStatus } from '@/lib/customers/poaValidityStatus'
import { companiesWithContradictingPoaLegalText, companiesWithPoaPurposeTemplateFindings, companiesWithStalePoaConfirmationTemplate, POA_LEGAL_TEXT_CONTRADICTION_WARNING, POA_CONFIRMATION_TEMPLATE_KEY, POA_CONFIRMATION_TEMPLATE_WARNING,
  POA_PURPOSE_TEMPLATE_FINDING_TEXT, POA_PURPOSE_TEMPLATE_KEYS, POA_PURPOSE_TEMPLATE_WARNING } from '@/lib/customers/poaConfirmationTemplate'
import { poaPurposeLabels, storedPoaScopes } from '@/lib/customers/poaPurposes'
import { isPartnerDeclaredPoaScope, PARTNER_DECLARED_SCOPE_NOTE } from '@/lib/partner-api/poaScope'
import { poaMailEvidence } from '@/lib/email/poaMailEvidence'
import { resolvePoaReplyAction, revokePowerOfAttorneyAction } from './actions'
import PoaArchiveActions from './PoaArchiveActions'
import AssignedMailDocuments from './AssignedMailDocuments'

export const dynamic = 'force-dynamic'
const text = (value: unknown) => typeof value === 'string' ? value : ''
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}
function date(value: unknown) {
  const parsed = new Date(text(value))
  return Number.isNaN(parsed.getTime()) ? '—' : new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(parsed)
}

export default async function PowersOfAttorneyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin = await requireAdminPageKeyAccess('customer.powers_of_attorney')
  const params = await searchParams
  const filters: PoaRegisterFilters = Object.fromEntries(['company', 'customer', 'verification', 'page'].map((key) => [key, typeof params[key] === 'string' ? params[key] : undefined]))
  const client = await createSupabaseServerClient()
  const result = await readPoaRegister(client, admin, filters)
  // Readiness: companies whose saved fullmakt confirmation still promises 12 months (read under the staff member's own access).
  const companyIds = result.companies.map((company) => text(company.id)).filter(Boolean)
  const templates = companyIds.length ? await client.from('company_email_templates').select('company_id,template_key,subject,body_html,body_text,is_active')
    .in('template_key', [...POA_PURPOSE_TEMPLATE_KEYS]).in('company_id', companyIds) : { data: [], error: null }
  const templateRows = templates.error ? [] : (templates.data ?? []) as Record<string, unknown>[]
  const staleCompanyIds = companiesWithStalePoaConfirmationTemplate(templateRows.filter((row) => row.template_key === POA_CONFIRMATION_TEMPLATE_KEY))
  // AVT-026/AVT-067: saved texts that contradict or cannot show what the fullmakt covers.
  const purposeTemplateReports = companiesWithPoaPurposeTemplateFindings(templateRows)
  const legalOverrides = companyIds.length ? await client.from('tenant_legal_overrides').select('company_id,module_key,status,title,body')
    .eq('module_key', 'power_of_attorney').in('status', ['approved', 'published']).in('company_id', companyIds) : { data: [], error: null }
  const contradictingLegalCompanyIds = legalOverrides.error ? [] : companiesWithContradictingPoaLegalText((legalOverrides.data ?? []) as Record<string, unknown>[])
  const companyName = new Map(result.companies.map((company) => [text(company.id), text(company.legal_name) || text(company.name)]))
  const canReview = admin.isPlatformAdmin || admin.permissions.some((permission) => ['poa.write', 'customers.write'].includes(permission))
  // The document route requires both; it also checks the tenant and records the reason.
  const canArchive = admin.isPlatformAdmin || ['poa.write', 'documents.write'].every((permission) => admin.permissions.includes(permission))
  const pageHref = (page: number) => {
    const next = new URLSearchParams()
    for (const [key, value] of Object.entries(filters)) if (value && key !== 'page' && (key !== 'company' || admin.isPlatformAdmin)) next.set(key, value)
    next.set('page', String(page))
    return `/admin/powers-of-attorney?${next}`
  }
  return <div className="min-h-screen bg-slate-50">
    <AdminHeader title="Fullmakter" subtitle={admin.isPlatformAdmin ? 'Sök fullmakter och originaldokument per bolag och kund.' : 'Era kunders fullmakter, godkännanden och originaldokument.'} userEmail={admin.email} />
    <main className="space-y-6 p-6 lg:p-8">
      {staleCompanyIds.length > 0 ? <section role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950">
        <h2 className="font-semibold">Mejlmall för fullmaktsbekräftelse behöver uppdateras</h2>
        <p className="mt-1">{POA_CONFIRMATION_TEMPLATE_WARNING}</p>
        <ul className="mt-2 list-disc pl-5">{staleCompanyIds.map((id) => <li key={id}>{companyName.get(id) || id}</li>)}</ul>
      </section> : null}
      {purposeTemplateReports.length > 0 ? <section role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950">
        <h2 className="font-semibold">Mejlmallar som inte visar vad fullmakten omfattar</h2>
        <p className="mt-1">{POA_PURPOSE_TEMPLATE_WARNING}</p>
        <ul className="mt-2 list-disc pl-5">{purposeTemplateReports.map((report) => <li key={`${report.companyId}:${report.templateKey}`}>
          {companyName.get(report.companyId) || report.companyId} ({report.templateKey}): {report.findings.map((finding) => POA_PURPOSE_TEMPLATE_FINDING_TEXT[finding]).join('; ')}
        </li>)}</ul>
      </section> : null}
      {contradictingLegalCompanyIds.length > 0 ? <section role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950">
        <h2 className="font-semibold">Fullmaktstext som säger mindre än fullmakten omfattar</h2>
        <p className="mt-1">{POA_LEGAL_TEXT_CONTRADICTION_WARNING}</p>
        <ul className="mt-2 list-disc pl-5">{contradictingLegalCompanyIds.map((id) => <li key={id}>{companyName.get(id) || id}</li>)}</ul>
      </section> : null}
      <form method="get" className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 md:grid-cols-4">
        {admin.isPlatformAdmin && <label className="text-sm font-semibold text-slate-700">Bolag
          <select name="company" defaultValue={filters.company ?? ''} className="mt-2 block w-full rounded-xl border border-slate-300 p-3">
            <option value="">Alla bolag</option>{result.companies.map((company) => <option key={text(company.id)} value={text(company.id)}>{text(company.legal_name) || text(company.name)} {text(company.org_number)}</option>)}
          </select>
        </label>}
        <label className="text-sm font-semibold text-slate-700">Kundnamn eller kundnummer
          <input name="customer" defaultValue={filters.customer ?? ''} maxLength={120} className="mt-2 block w-full rounded-xl border border-slate-300 p-3" />
        </label>
        <label className="text-sm font-semibold text-slate-700">Verifikatsnummer
          <input name="verification" defaultValue={filters.verification ?? ''} maxLength={120} className="mt-2 block w-full rounded-xl border border-slate-300 p-3" />
        </label>
        <div className="flex items-end gap-3"><button className="rounded-xl bg-slate-950 px-5 py-3 font-semibold text-white" type="submit">Sök fullmakter</button><Link href="/admin/powers-of-attorney" className="py-3 text-sm underline">Rensa</Link></div>
      </form>
      <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="min-w-full text-left text-sm"><caption className="sr-only">Fullmakter för valda kunder</caption>
          <thead className="bg-slate-100 text-slate-700"><tr>{[...(admin.isPlatformAdmin ? ['Bolag'] : []), 'Kund', 'Fullmakt och verifikatsnummer', 'Status och godkännande', 'Dokument'].map((heading) => <th scope="col" className="px-5 py-4" key={heading}>{heading}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-200">{result.powers.length === 0 && <tr><td colSpan={admin.isPlatformAdmin ? 5 : 4} className="px-5 py-8 text-slate-600">Inga fullmakter matchar sökningen.</td></tr>}
            {result.powers.map((power) => {
              const poa = power as Record<string, unknown>, customer = object(power.customer), company = object(power.company)
              const proof = poaMailEvidence(poa), validity = poaValidityStatus(poa), status = validity.state
              const id = text(poa.id), documentUrl = `/api/admin/powers-of-attorney/${encodeURIComponent(id)}/document`
              const purposes = poaPurposeLabels(storedPoaScopes(poa))
              return <tr key={id} className="align-top">
                {admin.isPlatformAdmin ? <td className="px-5 py-4">{text(company.legal_name) || text(company.name) || '—'}</td> : null}
                <td className="px-5 py-4"><Link className="font-semibold underline" href={`/admin/customers/${encodeURIComponent(text(poa.customer_id))}`}>{text(customer.company_name) || text(customer.full_name) || 'Öppna kund'}</Link><div className="mt-1 text-slate-600">{text(customer.customer_number)}</div></td>
                <td className="max-w-md px-5 py-4"><div>{text(poa.reference) || 'Fullmakt'}</div><div className="mt-1 break-all text-slate-600">Verifikatsnummer: {proof.verificationReference ?? 'Behöver kompletteras'}</div>
                  {purposes.length ? <div className="mt-2 text-slate-700"><div className="font-semibold">Fullmakten omfattar</div><ul className="mt-1 list-disc pl-5">{purposes.map((purpose) => <li key={purpose}>{purpose}</li>)}</ul>
                    {isPartnerDeclaredPoaScope(poa) ? <p className="mt-1 text-slate-600">{PARTNER_DECLARED_SCOPE_NOTE}</p> : null}</div>
                    : <div className="mt-2 text-slate-600">Omfattning framgår av den godkända fullmaktstexten.</div>}
                  {power.reviewRequests.map((review) => {
                    const reply = object(object(review.metadata).counterparty_reply)
                    return reply.requires_review === true ? <details key={text(review.id)} className="mt-3 rounded-xl bg-amber-50 p-3"><summary className="cursor-pointer font-semibold text-amber-900">Motparten begär åtgärd</summary>
                      <p className="mt-2">{text(review.last_error_message)}</p>
                      {canReview && <form action={resolvePoaReplyAction} className="mt-3 space-y-2">
                        <input type="hidden" name="request_id" value={text(review.id)} /><input type="hidden" name="poa_id" value={id} />
                        <label className="block">Vad har åtgärdats?<textarea name="resolution_note" required minLength={8} maxLength={1000} className="mt-1 block w-full rounded-lg border border-amber-300 p-2" /></label>
                        <p className="text-xs text-slate-600">Fullmakt och mottagare kontrolleras igen före nästa utskick.</p>
                        <button type="submit" className="rounded-lg bg-slate-900 px-3 py-2 font-semibold text-white">Markera åtgärdat för nytt försök</button>
                      </form>}
                    </details> : null
                  })}
                </td>
                <td className="px-5 py-4"><div className="font-semibold">{validity.label}</div><div className="mt-1 text-slate-600">Giltig {validity.periodLabel}</div><div className="mt-1 text-slate-600">{date(poa.accepted_at || poa.signed_at)}</div>{hasLegalPoaAcceptance(poa) ? <div className="mt-1 text-slate-600">{proof.bankidVerified ? 'BankID verifierat' : 'Registrerat godkännande'}</div> : null}</td>
                <td className="space-y-2 px-5 py-4">{status !== 'awaiting_signature' || text(poa.document_path) ? <><a href={documentUrl} target="_blank" rel="noreferrer" className="block font-semibold underline">Öppna PDF</a><a href={`${documentUrl}?download=1`} className="block underline">Ladda ner</a><span className="block text-xs text-slate-600">{text(poa.document_path) ? 'PDF sparad' : 'Godkännandet sparat; PDF skapas från originalunderlaget'}</span></> : <span className="text-slate-600">Inväntar komplett underlag</span>}{canArchive && status !== 'awaiting_signature' ? <PoaArchiveActions documentUrl={documentUrl} /> : null}{canReview && ['valid', 'upcoming', 'not_yet_valid', 'awaiting_signature'].includes(validity.state) ? <details className="rounded-lg border border-slate-200 p-2 text-sm">
                  <summary className="cursor-pointer font-semibold">Återkalla fullmakten</summary>
                  <form action={revokePowerOfAttorneyAction} className="mt-2 space-y-2">
                    <input type="hidden" name="poa_id" value={id} />
                    <label className="block">Skäl (sparas i loggen)<textarea name="revocation_reason" required minLength={10} maxLength={1000} className="mt-1 block w-full rounded-lg border border-slate-300 p-2" /></label>
                    <p className="text-xs text-slate-600">Återkallelsen gäller direkt och kan inte ångras. Behörigheter som bygger på fullmakten återkallas också.</p>
                    <button type="submit" className="rounded-lg bg-red-700 px-3 py-2 font-semibold text-white">Återkalla</button>
                  </form>
                </details> : null}</td>
              </tr>
            })}
          </tbody>
        </table>
      </section>
      {!admin.isPlatformAdmin && admin.companyId && admin.permissions.includes('documents.read') && <AssignedMailDocuments companyId={admin.companyId} actorUserId={admin.userId} />}
      <nav aria-label="Sidindelning för fullmakter" className="flex items-center gap-4">{result.page > 1 && <Link className="underline" href={pageHref(result.page - 1)}>Föregående</Link>}<span>Sida {result.page}</span>{result.hasMore && <Link className="underline" href={pageHref(result.page + 1)}>Nästa</Link>}</nav>
    </main>
  </div>
}
