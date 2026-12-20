/**
 * Plan 20261219 avtalsmallar, step C: the staff preview of the filled contract template on the
 * signing page, mounted by app/admin/customers/[id]/contracts/[contractId]/signature/page.tsx.
 * Renders nothing without a published template (the existing flow is unchanged) and nothing
 * editable for a signed contract.
 */
import { randomUUID } from 'node:crypto'

import { ContractDocumentView } from '@/components/contract-documents/ContractDocumentView'
import type { ContractTemplateStaffView } from '@/lib/customer-contracts/contractTemplateStaff'
import { saveContractTemplateFieldsAction } from '@/app/admin/customers/[id]/contracts/[contractId]/signature/templateActions'

const INPUT = 'rounded-2xl border border-slate-300 px-4 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-500'

export function ContractTemplateSendPanel({
  view,
  customerId,
  contractId,
  canWrite,
}: {
  view: ContractTemplateStaffView
  customerId: string
  contractId: string
  canWrite: boolean
}) {
  if (view.status === 'no_template' || view.status === 'signed') return null
  const blocked = view.status === 'missing_values'
  return (
    <section id="avtalsmall" className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <div>
        <h2 className="text-lg font-semibold">Avtalsdokument från avtalsmallen</h2>
        <p className="mt-1 text-sm text-slate-600">
          {view.templateTitle} (version {view.templateVersionNumber}). Kunden signerar exakt det här dokumentet; det fryses på signeringslänken när den skickas.
        </p>
      </div>

      {blocked ? (
        <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-semibold">
            {view.facilityCompletableAtSend
              ? 'Komplettera anläggningens adress i utskicksformuläret innan signeringslänken skickas.'
              : 'Signeringslänken kan inte skickas förrän uppgifterna nedan är kompletta.'}
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {view.missing.map((item) => (
              <li key={`${item.key}:${item.reason}`}><span className="font-medium">{item.label}:</span> {item.reason}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="text-xs text-slate-600">
        Anläggnings-ID, områdes-ID och elområde behövs inte för att skicka avtalet. Saknas de står det i avtalet att
        uppgiften hämtas från nätägaren med stöd av fullmakten. Anläggningens gatuadress, postnummer och ort krävs.
      </p>

      {view.html ? (
        <details open className="rounded-2xl border border-slate-200 p-4">
          <summary className="cursor-pointer font-medium">Förhandsgranska dokumentet</summary>
          <div className="mt-3 max-h-[36rem] overflow-y-auto">
            <ContractDocumentView html={view.html} label="Avtalsdokument" />
          </div>
          {view.documentSha256 ? <p className="mt-3 break-all text-xs text-slate-500">Kontrollsumma: {view.documentSha256}</p> : null}
        </details>
      ) : null}

      {canWrite && (view.fields.length > 0 || view.representative) ? (
        <form action={saveContractTemplateFieldsAction} className="space-y-4 rounded-2xl border border-slate-200 p-4">
          <h3 className="font-semibold">Justera uppgifter i avtalet</h3>
          <input type="hidden" name="customer_id" value={customerId} />
          <input type="hidden" name="customer_contract_id" value={contractId} />
          <input type="hidden" name="expected_updated_at" value={view.expectedUpdatedAt} />
          <input type="hidden" name="edit_request_id" value={randomUUID()} />
          {view.readOnlyNote ? <p className="text-xs text-slate-600">{view.readOnlyNote}</p> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            {view.fields.map((field) => (
              <label key={field.name} className="grid gap-1 text-sm">
                <span className="font-medium text-slate-700">{field.label}</span>
                {field.kind === 'discount_unit' ? (
                  <select name={field.name} defaultValue={field.value} disabled={!field.editable} className={INPUT}>
                    <option value="">Ingen kampanj</option>
                    <option value="sek_month">kr/månad</option>
                    <option value="ore_per_kwh">öre/kWh</option>
                    <option value="percent">Procent</option>
                  </select>
                ) : field.kind === 'portfolio' ? (
                  <select name={field.name} defaultValue={field.value} disabled={!field.editable} className={INPUT}>
                    <option value="">Välj portfölj</option>
                    {view.portfolios.map((portfolio) => <option key={portfolio.id} value={portfolio.id}>{portfolio.name}</option>)}
                  </select>
                ) : (
                  <input
                    name={field.name}
                    type={field.kind === 'date' ? 'date' : 'text'}
                    inputMode={field.kind === 'date' ? undefined : field.kind === 'integer' ? 'numeric' : 'decimal'}
                    defaultValue={field.value}
                    disabled={!field.editable}
                    className={INPUT}
                  />
                )}
              </label>
            ))}
            {view.representative ? (
              <>
                <label className="grid gap-1 text-sm">
                  <span className="font-medium text-slate-700">Företrädare (namn)</span>
                  <input name="business_representative_name" defaultValue={view.representative.name} className={INPUT} />
                </label>
                <label className="grid gap-1 text-sm">
                  <span className="font-medium text-slate-700">Företrädarens personnummer (valfritt)</span>
                  <input name="business_representative_personal_number" defaultValue={view.representative.personalNumber} className={INPUT} />
                </label>
              </>
            ) : null}
          </div>
          {view.reasonRequired ? (
            <div className="grid gap-2 text-sm">
              <label className="grid gap-1">
                <span className="font-medium text-slate-700">Orsak till ändrade priser eller villkor</span>
                <input name="override_reason" className={INPUT} />
              </label>
              {view.editPath === 'unsigned_edit' ? (
                <label className="flex items-start gap-2">
                  <input type="checkbox" name="acknowledge_current_terms" className="mt-1 size-4 shrink-0" />
                  <span>Skapa en ny kundspecifik avtalsversion med aktuella villkor. Öppna signeringslänkar återkallas och kunden signerar den nya versionen.</span>
                </label>
              ) : null}
            </div>
          ) : null}
          <button type="submit" className="rounded-2xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800">
            Spara och uppdatera dokumentet
          </button>
        </form>
      ) : null}
    </section>
  )
}
