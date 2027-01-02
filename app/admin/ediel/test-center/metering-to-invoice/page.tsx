import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import { DiagnosticDetails } from '@/components/admin/ediel/OperatorFeedback'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import type { TestCenterCompanyOption, TestCenterCustomerOption } from '@/lib/ediel/testing/testCenterRuntimeReadModel'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { loadTestCenterRuntimeOptions } from '@/lib/ediel/testing/testCenterRuntimeReadModel'
import {
  importRawEdifactAndRunTestCenterAction,
  runTestCenterMeteringToInvoiceAction,
} from '@/app/admin/ediel/test-center/actions'

export const dynamic = 'force-dynamic'

type PageProps = {
  searchParams?: Promise<{ runStatus?: string; runMessage?: string }>
}

function companyName(companies: TestCenterCompanyOption[], id?: string | null) {
  const pos = companies.findIndex(row => row.id === id)
  return pos < 0 ? 'Bolag saknas' : companies[pos].name?.trim() || `Provbolag ${pos + 1}`
}

function customerName(customers: TestCenterCustomerOption[], id?: string | null, companyId?: string | null) {
  const pos = customers.findIndex(row => row.id === id && row.company_id === companyId)
  if (pos < 0) return 'Kunden saknas i listan'
  return customers[pos].customer_number?.trim() ? `Kund ${customers[pos].customer_number}` : `Provkund ${pos + 1}`
}

function received(date?: string | null) {
  return date && Number.isFinite(Date.parse(date))
    ? new Date(date).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' })
    : 'Tid saknas'
}

function CompanyAndCustomerFields({
  companies,
  customers,
  disabled,
}: {
  companies: Array<{ id: string; name?: string | null }>
  customers: Array<{ id: string; company_id?: string | null; customer_number?: string | null }>
  disabled: boolean
}) {
  return (
    <>
      <label className="space-y-2 text-sm font-bold text-slate-800">
        <span>Bolag</span>
        <select name="runtimeCompanyId" required disabled={disabled} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-medium disabled:bg-slate-100">
          <option value="">Välj bolag</option>
          {companies.map((company) => (
            <option key={company.id} value={company.id}>{companyName(companies, company.id)}</option>
          ))}
        </select>
      </label>

      <label className="space-y-2 text-sm font-bold text-slate-800">
        <span>Testkund</span>
        <select name="runtimeCustomerId" required disabled={disabled} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-medium disabled:bg-slate-100">
          <option value="">Välj kund</option>
          {customers.map((customer) => (
            <option key={customer.id} value={customer.id}>
              {customerName(customers, customer.id, customer.company_id)} · {companyName(companies, customer.company_id)}
            </option>
          ))}
        </select>
      </label>
    </>
  )
}

export default async function MeteringToInvoiceTestCenterPage({ searchParams }: PageProps) {
  const context = await requirePlatformAdminAccess()
  const technical = context.isPlatformAdmin && context.roles.some(isPlatformSuperAdminRole)
  const params = await searchParams
  const runStatus = params?.runStatus === 'success' ? 'success' : params?.runStatus === 'error' ? 'error' : null
  const { companies, customers, messages, error } = await loadTestCenterRuntimeOptions()
  const disabled = Boolean(error)

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader
        title="Mätvärde → faktura"
        subtitle="Prova hela vägen från inkommande mätvärden till faktura. Det här provet kan bara köras i testmiljön."
        userEmail={context.email}
        workspaceName="Platform"
        workspaceMode="platform"
      />

      <main className="space-y-6 p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/admin/ediel/test-center" className="text-sm font-bold text-emerald-800 hover:underline">
            ← Tillbaka till provöversikten
          </Link>
          <div className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black uppercase tracking-[0.16em] text-emerald-800">
            Inget skickas ut
          </div>
        </div>

        {runStatus && params?.runMessage ? (
          <section className={`rounded-2xl border px-4 py-3 text-sm font-semibold ${
            runStatus === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}>
             {runStatus === 'success' ? 'Provet är klart.' : 'Provet kunde inte slutföras. Kontrollera bolag, kund, månad och mätvärden.'}
            <DiagnosticDetails allowed={technical}>{params.runMessage}</DiagnosticDetails>
          </section>
        ) : null}

        {error ? (
          <section className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-900">
            {adminProblem('GX-EDIEL-TEST-CENTER-METERING-TO-INVOICE-01', 'Alla provuppgifter kunde inte hämtas. Försök igen innan du startar provet.')}
          </section>
        ) : null}

        <section className="rounded-3xl border border-emerald-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-800">Nytt prov</p>
          <h1 className="mt-2 text-2xl font-black text-slate-950">Läs in mätvärden från en fil eller klistra in meddelandet</h1>
          <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-700">
            Vi kontrollerar att meddelandet innehåller mätvärden och att mätpunkten tillhör den provkund och det bolag du har valt.
            Sedan beräknar vi ett fakturautkast i testmiljön. När provet är klart kan du följa varje steg.
          </p>

          <form action={importRawEdifactAndRunTestCenterAction} className="mt-6 grid gap-4 lg:grid-cols-2">
            <CompanyAndCustomerFields companies={companies} customers={customers} disabled={disabled} />

            <label className="space-y-2 text-sm font-bold text-slate-800">
              <span>Fakturamånad</span>
              <input type="month" name="runtimeBillingMonth" required disabled={disabled} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-medium disabled:bg-slate-100" />
            </label>

            <label className="space-y-2 text-sm font-bold text-slate-800">
              <span>Vad vill du prova?</span>
              <select name="testScenario" defaultValue="baseline" disabled={disabled} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-medium disabled:bg-slate-100">
                <option value="baseline">Vanlig beräkning</option>
                <option value="duplicate">Läs samma meddelande två gånger</option>
                <option value="missing_values">Ta bort det första mätvärdet</option>
                <option value="correction">Rätta ett mätvärde efter första beräkningen</option>
                <option value="rebilling">Rätta och beräkna fakturan på nytt</option>
              </select>
              <span className="block text-xs font-medium leading-5 text-slate-500">Alla prov utgår från samma meddelande. Originalfilen ändras inte.</span>
            </label>

            <label className="space-y-2 text-sm font-bold text-slate-800">
              <span>Fil med mätvärden, högst 2 MB</span>
              <input type="file" name="edifactFile" accept=".edi,.edifact,.txt,text/plain" disabled={disabled} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100" />
            </label>

            <label className="space-y-2 text-sm font-bold text-slate-800 lg:col-span-2">
              <span>Eller klistra in hela meddelandet</span>
              <textarea
                name="rawEdifact"
                rows={10}
                disabled={disabled}
                placeholder="Klistra in meddelandet här"
                className="w-full rounded-xl border border-slate-300 bg-slate-950 px-3 py-3 font-mono text-xs leading-5 text-slate-100 disabled:bg-slate-200"
              />
            </label>

            <div className="lg:col-span-2 flex justify-end">
              <button disabled={disabled} className="rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-black text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-400">
                Läs in och visa provresultat
              </button>
            </div>
          </form>
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-600">Befintligt testmeddelande</p>
          <h2 className="mt-2 text-xl font-black text-slate-950">Kör om ett tidigare prov med mätvärden</h2>
          <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-700">
            Välj ett tidigare mottaget meddelande med mätvärden som hör till provkunden. Endast meddelanden från testmiljön kan användas.
          </p>

          <form action={runTestCenterMeteringToInvoiceAction} className="mt-6 grid gap-4 lg:grid-cols-2">
            <CompanyAndCustomerFields companies={companies} customers={customers} disabled={disabled} />

            <label className="space-y-2 text-sm font-bold text-slate-800 lg:col-span-2">
              <span>Mätvärden från inkommande prov</span>
              <select name="runtimeEdielMessageId" required disabled={disabled} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-medium disabled:bg-slate-100">
                <option value="">Välj testmeddelande</option>
                {messages.map((message, index) => (
                  <option key={message.id} value={message.id}>
                    Prov {index + 1} · {companyName(companies, message.company_id)} · {customerName(customers, message.customer_id, message.company_id)} · {received(message.created_at)}
                  </option>
                ))}
              </select>
            </label>

            <DiagnosticDetails allowed={technical}>
              {messages.map((message, index) => (
                <p key={message.id}>Prov {index + 1} · {message.message_code} · {message.status} · {message.id} · {message.company_id} · {message.customer_id}</p>
              ))}
            </DiagnosticDetails>

            <label className="space-y-2 text-sm font-bold text-slate-800">
              <span>Fakturamånad</span>
              <input type="month" name="runtimeBillingMonth" required disabled={disabled} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-medium disabled:bg-slate-100" />
            </label>

            <div className="flex items-end">
              <button disabled={disabled} className="w-full rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-black text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-400">
                Kör och visa provresultat
              </button>
            </div>
          </form>
        </section>

        <section className="grid gap-4 md:grid-cols-7">
          {[
            ['1', 'Originalfil', 'Kontrollera att rätt fil lästes in.'],
            ['2', 'Kontroll', 'Se vad meddelandet innehåller och om något saknas.'],
            ['3', 'Mätvärden', 'Förbrukning under vald månad.'],
            ['4', 'Underlag', 'Se om något hindrar faktureringen.'],
            ['5', 'Beräkning', 'Se hur kostnaden räknades ut.'],
            ['6', 'Faktura', 'Granska fakturautkastet.'],
            ['7', 'Ursprung', 'Följ uppgifterna tillbaka till originalfilen.'],
          ].map(([step, title, text]) => (
            <div key={step} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-black text-emerald-700">STEG {step}</div>
              <div className="mt-1 font-black text-slate-950">{title}</div>
              <div className="mt-2 text-sm leading-5 text-slate-600">{text}</div>
            </div>
          ))}
        </section>
      </main>
    </div>
  )
}
