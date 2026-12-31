'use client'

export default function UnresolvedSummaryCards({
 requestsCount,
 switchRelatedCount,
 meteringAndBillingCount,
 requestsMissingGridOwner,
 requestsWithInactiveRouteMatch,
 requestsWithManualChoiceAvailable,
}: {
 requestsCount: number
 switchRelatedCount: number
 meteringAndBillingCount: number
 requestsMissingGridOwner: number
 requestsWithInactiveRouteMatch: number
 requestsWithManualChoiceAvailable: number
}) {
 return (
 <section className="grid gap-4 xl:grid-cols-6">
 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Öppna unresolved</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {requestsCount}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Alla utskick som har fastnat.
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Leverantörsbyten</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {switchRelatedCount}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Leverantörsbyten som fastnat före sändning.
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Mätvärden och fakturering</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {meteringAndBillingCount}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Begäranden om mätvärden och fakturaunderlag.
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Nätägare saknas</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {requestsMissingGridOwner}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Välj nätägare på anläggningen.
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Avstängda kopplingar</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {requestsWithInactiveRouteMatch}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Kopplingen finns men är avstängd.
 </div>
 </div>

 <div className="rounded-3xl border border-emerald-200 bg-emerald-50/60 p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Koppling att välja</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {requestsWithManualChoiceAvailable}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Utskick där du kan välja koppling här.
 </div>
 </div>
 </section>
 )
}