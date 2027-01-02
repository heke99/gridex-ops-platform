import { adminProblem } from '@/lib/admin/adminProblem'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import { hasPowerOfAttorney } from '@/lib/customers/documentAiExtraction'
import AdminHeader from '@/components/admin/AdminHeader'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { canPresentAdminAction } from '@/lib/admin/actionPresentation'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { createDocumentAiExtractionAction, reviewDocumentAiExtractionAction } from './actions'
import { formatStatusLabel } from '@/lib/ui/format'

export const dynamic = 'force-dynamic'

type ExtractionRow = {
  id: string
  customer_id: string | null
  source_file_name: string | null
  raw_text: string | null
  status: string
  extracted_fields: Record<string, unknown> | null
  field_confidence: Record<string, unknown> | null
  detected_signatures: Array<Record<string, unknown>> | null
  detected_authorizations: Array<Record<string, unknown>> | null
  detected_sites: Array<Record<string, unknown>> | null
  detected_invoice_address: Record<string, unknown> | null
  review_notes: string | null
  created_at: string
}

function tone(status: string) {
  if (status === 'approved_for_manual_create') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (status === 'rejected') return 'border-red-200 bg-red-50 text-red-800'
  return 'border-amber-200 bg-amber-50 text-amber-900'
}

function asJson(value: unknown) {
  if (!value || (typeof value === 'object' && Object.keys(value as Record<string, unknown>).length === 0)) return '—'
  return JSON.stringify(value, null, 2)
}

export default async function BillingAiParserPage() {
  const admin = await requireAdminPageKeyAccess('billing.import')
  const scope = await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })
  const companyId = scope.companyId
  // Same check as the review actions: only roles that may write customers or documents see the forms.
  const canReview = companyId ? await canPresentAdminAction(['customers.write', 'documents.write']) : false
  const supabase = await createSupabaseServerClient()

  const { data, error } = companyId
    ? await supabase
        .from('document_ai_extractions')
        .select('id, customer_id, source_file_name, raw_text, status, extracted_fields, field_confidence, detected_signatures, detected_authorizations, detected_sites, detected_invoice_address, review_notes, created_at')
        .eq('company_id', companyId)
        .order('created_at', { ascending: false })
        .limit(40)
    : { data: [], error: null }

  const rows = error ? [] : ((data ?? []) as ExtractionRow[])

  return (
    <div className="min-h-screen">
      <AdminHeader
        title="Granska inskannade dokument"
        subtitle="Inskannade avtal och fullmakter läses av automatiskt. Systemet föreslår uppgifter, men ingen kund skapas förrän någon har granskat dem."
        userEmail={admin.email}
      />
      <div className="grid gap-6 p-8 xl:grid-cols-[440px_minmax(0,1fr)]">
        {canReview ? <form action={createDocumentAiExtractionAction} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Ny granskning</p>
          <h2 className="mt-2 text-lg font-semibold text-slate-950">Klistra in texten från dokumentet</h2>
          <p className="mt-2 text-sm leading-6 text-slate-700">Använd detta för inskannade avtal och fullmakter. Förslaget måste granskas innan kund, anläggning eller avtal skapas.</p>
          <div className="mt-5 grid gap-4">
            <input aria-label="Dokumentets namn" name="source_file_name" placeholder="Dokumentets namn" className="h-11 rounded-2xl border border-slate-300 px-4 text-sm" />
            <input aria-label="Kundens id, om dokumentet hör till en befintlig kund" name="customer_id" placeholder="Kundens id, om dokumentet hör till en befintlig kund" className="h-11 rounded-2xl border border-slate-300 px-4 text-sm" />
            <textarea aria-label="Text från dokumentet" name="raw_text" rows={12} placeholder="Text från dokumentet" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" />
            <textarea aria-label="Intern granskningsnotering" name="review_notes" rows={3} placeholder="Intern granskningsnotering" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" />
            <button className="rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800">Lägg till för granskning</button>
          </div>
        </form> : <section className="rounded-3xl border border-slate-200 bg-white p-6 text-sm text-slate-700 shadow-sm">Du kan se granskningskön. Nya dokument läggs till och granskas av kundtjänst eller drift.</section>}

        <section className="rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-6 py-5">
            <h2 className="text-lg font-semibold text-slate-950">Granskningskö</h2>
            <p className="mt-1 text-sm text-slate-700">Föreslagna uppgifter, hur säkra förslagen är, underskrifter, fullmakter, anläggningar och fakturaadress.</p>
            {error ? <p className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{adminProblem('GX-BILLING-AI-PARSER-01', 'Granskningskön kunde inte läsas just nu. Försök igen senare.')}</p> : null}
          </div>
          <div className="space-y-4 p-6">
            {rows.length === 0 ? <div className="rounded-2xl border border-dashed p-8 text-center text-sm text-slate-600">Inga dokument väntar på granskning.</div> : null}
            {rows.map((row) => {
              const assessment = hasPowerOfAttorney(row.raw_text ?? '') ? row.extracted_fields?.recipientAssessment ?? 'unidentified' : null
              const confirmRecipient = assessment === 'ambiguous' || assessment === 'unidentified'
              return <article key={row.id} className="rounded-2xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${tone(row.status)}`}>{formatStatusLabel(row.status)}</span>
                  <span className="text-xs text-slate-500">{formatSwedishTime(row.created_at)}</span>
                </div>
                <div className="mt-3 text-sm font-semibold text-slate-950">{row.source_file_name ?? 'Dokument utan filnamn'}</div>
                <div className="mt-1 text-xs text-slate-600">Kund: {row.customer_id ?? 'Ej kopplad'}</div>
                {Boolean(assessment) && <p className="mt-2 text-sm">
                  {assessment === 'match'
                    ? 'Fullmaktstagarens organisationsnummer stämmer. Granska originalet och rätten att anlita ombud innan du beslutar.'
                    : assessment === 'mismatch'
                      ? 'Fullmakten är ställd till ett annat bolag. Godkännande är spärrat.'
                      : assessment === 'unidentified'
                        ? 'Uppgift saknas. Kontrollera fullmaktstagarens organisationsnummer i originalet.'
                        : 'Kontrollera fullmaktens mottagare och omfattning i originalet.'}
                </p>}
                <div className="mt-4 grid gap-3 lg:grid-cols-2">
                  <pre className="max-h-52 overflow-auto rounded-2xl bg-slate-50 p-3 text-xs text-slate-700">{asJson(row.extracted_fields)}</pre>
                  <pre className="max-h-52 overflow-auto rounded-2xl bg-slate-50 p-3 text-xs text-slate-700">{asJson({ confidence: row.field_confidence, signatures: row.detected_signatures, authorizations: row.detected_authorizations, sites: row.detected_sites, invoiceAddress: row.detected_invoice_address })}</pre>
                </div>
                {canReview ? <form action={reviewDocumentAiExtractionAction} className="mt-4 grid gap-3 md:grid-cols-[1fr_2fr_auto]">
                  <input type="hidden" name="extraction_id" value={row.id} />
                  {confirmRecipient && <div className="space-y-2 text-sm md:col-span-3">
                    {row.review_notes && <p>Tidigare notering: {row.review_notes}</p>}
                    <label className="flex items-start gap-2">
                      <input type="checkbox" name="recipient_confirmed" value="yes" />
                      Jag har granskat originalet och bekräftar att fullmakten är ställd till valt bolag.
                    </label>
                    <p>För att godkänna behöver du kryssa i rutan och ange hur du kontrollerade mottagaren.</p>
                  </div>}
                  <select aria-label="Granskningsstatus" name="status" defaultValue={row.status} className="h-11 rounded-2xl border border-slate-300 bg-white px-4 text-sm">
                    <option value="needs_review">Kräver granskning</option>
                    {assessment !== 'mismatch' && <option value="approved_for_manual_create">Godkänd – skapas manuellt</option>}
                    <option value="rejected">Avvisad</option>
                  </select>
                  <input aria-label={confirmRecipient ? 'Skäl för godkännande' : 'Granskningsnotering'} name="review_notes" defaultValue={confirmRecipient ? '' : row.review_notes ?? ''} placeholder={confirmRecipient ? 'Skäl för godkännande' : 'Granskningsnotering'} className="h-11 rounded-2xl border border-slate-300 px-4 text-sm" />
                  <button className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-800">Spara</button>
                </form> : null}
              </article>
            })}
          </div>
        </section>
      </div>
    </div>
  )
}
