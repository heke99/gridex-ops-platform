import Link from 'next/link'
import { sendSpecificationAction } from '@/app/admin/billing/production/actions'
import { specificationEmail, type SpecificationList } from '@/lib/production/specification'
import PageLinks from './PageLinks'
import SettingsForm from './SettingsForm'

const card = 'space-y-4 rounded-3xl border border-slate-200 bg-white p-6 text-sm shadow-sm', title = 'text-lg font-black text-slate-950'
const STATE = { queued: 'Mejlet är på väg.', failed: 'Mejlet gick inte fram. Försök igen eller skicka med post.', uncertain: 'Det är osäkert om mejlet kom fram. Skicka med post.' } as const

/** Kunder utan inloggning till Mina sidor. En person skickar, aldrig systemet. */
export default function SpecificationSection({ list, companyId, canWrite, page = 1 }: { list: SpecificationList | null; companyId: string; canWrite: boolean; page?: number }) {
  return (
    <section id="specifikationer" className={card}>
      <h2 className={title}>Specifikationer att skicka</h2>
      {list ? <>
        <p>De här kunderna kan inte logga in på Mina sidor eller har inte godkänt elektronisk självfaktura. Skicka därför specifikationen av deras elproduktion för sig. Tiden att invända räknas från den dag du skickar den. Inget skickas av sig självt.</p>
        {list.hiddenCustomers ? <p className="rounded-2xl bg-amber-50 p-4 text-amber-950">{list.hiddenCustomers} skyddade kunder visas inte för dig på den här sidan.</p> : null}
        <PageLinks page={page} total={list.total} name="specifikationer" anchor="specifikationer" />
        {list.rows.map(row => {
          const email = specificationEmail(row), waiting = row.emailLogId !== null
          return (
            <article key={row.itemId} className="space-y-3 border-t pt-3">
              <p><Link className="font-semibold underline" href={`/admin/customers/${row.customerId}`}>{row.name || 'Kund'}</Link> · {row.billingMonth}{row.invoiceNumber ? ` · faktura ${row.invoiceNumber}` : ''}</p>
              {row.emailState ? <p>{STATE[row.emailState]}</p> : null}
              <p><a className="font-semibold underline" href={`/admin/billing/production/specifikation/${row.itemId}`} target="_blank" rel="noreferrer">Öppna och skriv ut specifikationen</a>{row.settled && row.exportItemId ? <> · <a className="font-semibold underline" href={`/admin/billing/invoices/${row.exportItemId}/faktura`} target="_blank" rel="noreferrer">Skriv ut fakturan</a></> : null}</p>
              {waiting ? null : email ? (
                <SettingsForm action={sendSpecificationAction} companyId={companyId} button="Skicka med e-post" canWrite={canWrite}><input type="hidden" name="item_id" value={row.itemId} /><input type="hidden" name="method" value="email" /><p>Skickas till {email}.</p></SettingsForm>
              ) : <p>{row.settled ? 'Fakturan är på 0 kr. Lägg fakturan och specifikationen i samma brev.' : row.paperOnly ? 'Kunden har inte godkänt elektronisk självfaktura.' : row.method === 'paper' ? 'Kunden har valt papper.' : 'Kunden har ingen giltig e-postadress för faktura.'} Skriv ut specifikationen och skicka den med post.</p>}
              {waiting && row.emailState !== 'uncertain' ? null : <SettingsForm action={sendSpecificationAction} companyId={companyId} button="Jag har skickat den med post i dag" canWrite={canWrite}><input type="hidden" name="item_id" value={row.itemId} /><input type="hidden" name="method" value="paper" /></SettingsForm>}
            </article>
          )
        })}
        {list.total ? null : <p>Det finns inget att skicka.</p>}
      </> : <p role="alert">Listan kunde inte läsas, eller så saknar du behörighet till den.</p>}
    </section>
  )
}
