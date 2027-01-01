import SubmitButton from '@/components/admin/customers/document-card/SubmitButton'
import { voidInvoiceDraftAction } from './actions'

export default function VoidInvoiceDraftPanel({ invoiceId, itemId, billingMonth, rejected = false }: { invoiceId: string; itemId: string; billingMonth: string; rejected?: boolean }) {
  const title = rejected ? 'Makulera avvisat utkast' : 'Makulera utkastet'
  return (
    <details className="rounded-2xl border border-slate-200 bg-white p-5 text-sm shadow-sm">
      <summary className="cursor-pointer font-semibold text-slate-950">{title}</summary>
      <form action={voidInvoiceDraftAction} className="mt-3 space-y-3">
        {rejected ? (
          <>
            <input type="hidden" name="decision" value="void_rejected" />
            <p>Kontrollera med fakturapartnern att ingen faktura har skapats. Om du är osäker ska du låta utkastet vara kvar.</p>
            <label className="block font-semibold">
              <input type="checkbox" name="partner_checked" value="yes" required /> Partnern har bekräftat att ingen faktura har skapats.
            </label>
            <p>Avslaget sparas. Efter makuleringen kan du rätta uppgifterna, räkna om underlaget och förbereda ett nytt utkast. Inget skickas nu.</p>
          </>
        ) : <p className="text-slate-600">Fakturan är inte utfärdad. Utkastet sparas som makulerat och det låsta priset släpps. Beräkna sedan månadens underlag på nytt och förbered fakturorna igen. Ett avdrag för produktion räknas in i nästa faktura.</p>}
        <input type="hidden" name="invoice_id" value={invoiceId} />
        <input type="hidden" name="item_id" value={itemId} />
        <input type="hidden" name="billing_month" value={billingMonth} />
        <label className="block font-semibold text-slate-800">Motivering
          <textarea name="reason" required minLength={5} maxLength={1000} rows={2} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-normal" />
        </label>
        <SubmitButton idleLabel={title} pendingLabel="Makulerar…" tone="secondary" />
      </form>
    </details>
  )
}
