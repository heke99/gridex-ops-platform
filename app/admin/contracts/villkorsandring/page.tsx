import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageKeyAccess, requireCompanyScopedAdminAccess } from '@/lib/admin/guards'
import { canPresentAdminAction, canPresentCompanyOperationalAction } from '@/lib/admin/actionPresentation'
import { requirePageCompany } from '@/lib/contract-renewals/pageCompany'
import { listTermsChangePrices } from '@/lib/contract-renewals/termsChangePrice'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { registerTermsChangeNoticeAction } from './actions'
import { TermsChangePrices } from './TermsChangePrices'

export const dynamic = 'force-dynamic'

const input = 'mt-1 block w-full rounded border border-slate-400 p-2'

export default async function VillkorsandringPage({ searchParams }: { searchParams: Promise<{ company?: string; contract?: string; status?: string; message?: string }> }) {
  const params = await searchParams
  // The page is always guarded; without ?company it uses the company the user works in.
  const access = await requireAdminPageKeyAccess('contracts.catalog')
  const companyId = requirePageCompany(params.company, access)
  if (companyId) await requireCompanyScopedAdminAccess(companyId)
  const canRegister = companyId ? await canPresentAdminAction([], { companyId }) : false
  const [prices, canWritePrices] = companyId
    ? await Promise.all([listTermsChangePrices(companyId), canPresentCompanyOperationalAction({ allOf: ['contracts.read', 'pricing.write'] }, companyId)])
    : [[], false]
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <AdminHeader title="Villkorsändring" subtitle="Registrera ett särskilt meddelande om ändrade villkor som redan har skickats till kunden, och lägg in det nya priset när dagen har kommit." />
      {params.message && (
        <p role={params.status === 'error' ? 'alert' : 'status'} className={params.status === 'error' ? 'rounded bg-red-50 p-3 text-red-800' : 'rounded bg-emerald-50 p-3 text-emerald-800'}>{params.message}</p>
      )}
      {!companyId ? <p>Välj ett bolag först.</p> : !canRegister ? <p>Villkorsändringar registreras av bolagets administratör.</p> : (
        <>
        <div role="note" className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">Systemet skickar inget meddelande härifrån. Skicka det själv till kunden först, och registrera det sedan här.</p>
          <p>Meddelandet ska vara särskilt, alltså inte bara stå på en faktura eller i en allmän information, och innehålla:</p>
          <ul className="list-disc pl-5">
            <li>vad som ändras och från vilken dag,</li>
            <li>skälet till ändringen och de nya villkoren, alltid när priset ändras,</li>
            <li>att kunden har rätt att säga upp avtalet och hur.</li>
          </ul>
          <p>Villkoren får bara ändras om det signerade avtalet ger bolaget rätt till det, och aldrig under bindningstiden. Kontrollera avtalet innan du skickar meddelandet. Saknas rätten behövs ett nytt avtal med kunden.</p>
          <p>Privatkund: meddelandet skickas senast två månader före ändringen. Företag och föreningar: senast två veckor före.</p>
          <p>Ett nytt pris efter bindningstiden hanteras på sidan <Link href={`/admin/contracts/forlangningar/priser?company=${companyId}`} className="underline">Priser efter bindningstiden</Link>, inte här.</p>
          <p>Texten i fältet Skäl kontrolleras men sparas inte. Spara en kopia av meddelandet och ange var den finns i fältet Meddelandets referens.</p>
        </div>
        <form action={registerTermsChangeNoticeAction} className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="company_id" value={companyId} />
          <label className="text-sm sm:col-span-2">Avtalets id<input required name="contract_id" defaultValue={params.contract ?? ''} className={input} /></label>
          <label className="text-sm">Meddelandet skickat<input required type="date" name="notice_sent_on" max={currentStockholmCalendarDate()} className={input} /></label>
          <label className="text-sm">Ändringen gäller från<input required type="date" name="effective_on" className={input} /></label>
          <label className="text-sm sm:col-span-2">Skäl till ändringen<textarea required name="reason" maxLength={1000} className={input} /></label>
          <label className="text-sm">Meddelandets referens<input required name="notice_reference" maxLength={100} className={input} /></label>
          <label className="text-sm">Kanal
            <select name="channel" defaultValue="email" className={input}><option value="email">E-post</option><option value="post">Brev</option><option value="portal">Kundportal</option></select>
          </label>
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="termination_right_stated" value="yes" required className="mt-1" />
            Meddelandet anger kundens rätt att säga upp avtalet.
          </label>
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="notice_was_sent" value="yes" required className="mt-1" />
            Jag bekräftar att meddelandet är skickat till kunden den dag som anges ovan, med skälet till ändringen.
          </label>
          <div className="sm:col-span-2"><button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Registrera skickat meddelande</button></div>
        </form>
        </>
      )}
      {companyId && <TermsChangePrices rows={prices} companyId={companyId} canWrite={canWritePrices} />}
    </main>
  )
}
