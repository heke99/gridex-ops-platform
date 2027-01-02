// r4456: NY.68 (17.4)
import Link from 'next/link'
import ProductionApprovalButton from './ProductionApprovalButton'
import { approveCompanyProductionAction, completeCompanyProductionApprovalAction, resumeCompanyProductionAction } from '@/app/admin/platform/go-live/approval-actions'
import { capabilityLabel, changedText, missingText, type ProductionActivationOptions, type ProductionBlock } from '@/lib/ediel/productionActivation'
import type { ProductionReadinessResult } from '@/lib/ediel/productionReadiness'

const SELECT = 'mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-950'

/** Valet som provkörningen prövar. Bara roller med godkänt aktörstest och gröna kontroller går att välja. */
export function ProductionChoiceFields({ options }: { options: ProductionActivationOptions | null }) {
  const ready = options?.capabilities.filter((item) => item.ready) ?? []
  if (ready.length === 0) return <p className="text-sm font-semibold text-amber-900">Ingen roll går att välja än. Se vad som saknas för varje roll.</p>
  return (
    <div className="space-y-3">
      <label className="block text-sm font-bold text-slate-950">Roll, meddelandetyp och kod
        <select name="capability" required defaultValue="" className={SELECT}>
          <option value="" disabled>Välj</option>
          {ready.flatMap((item) => item.codes.map((code) => (
            <option key={`${item.actorRole}|${item.messageFamily}|${code}`} value={`${item.actorRole}|${item.messageFamily}|${code}`}>{capabilityLabel(item)} {code}</option>
          )))}
        </select>
      </label>
      <label className="block text-sm font-bold text-slate-950">Produktionsrutt
        <select name="route_profile_id" required defaultValue="" className={SELECT}>
          <option value="" disabled>Välj</option>
          {ready.map((item) => (
            <optgroup key={`${item.actorRole}|${item.messageFamily}`} label={capabilityLabel(item)}>
              {item.routes.map((route) => <option key={route.id} value={route.id}>{route.name}{route.receiverEdielId ? ` (${route.receiverEdielId})` : ''}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
    </div>
  )
}

export function ProductionApprovalPanel({ companyId, readiness, options, block, serviceWaits = null }: {
  companyId: string; readiness: ProductionReadinessResult | null; options: ProductionActivationOptions | null; block: ProductionBlock | null
  /** Text när bolagets energitjänst väntar på en egen mätvärdesväg. */
  serviceWaits?: string | null
}) {
  const wizard = `/admin/platform/go-live/${companyId}/route-wizard`
  const held = options?.heldMessages ?? 0
  const complete = block?.state === 'live' && options?.completionRequired === true
  const canApprove = Boolean(readiness && readiness.blockingIssues.length === 0 && options?.capabilities.some((item) => item.ready) && block && (block.state !== 'live' || complete) && options.mayActivate)
  const paused = block?.state === 'paused'
  return (
    <section aria-labelledby="godkann-bolaget" className="space-y-6 rounded-3xl border border-emerald-300 bg-white p-6 shadow-sm">
      <div className="max-w-3xl">
        <h2 id="godkann-bolaget" className="text-2xl font-black text-slate-950">Godkänn med bevis från Edielportalen</h2>
        <p className="mt-2 text-sm font-semibold leading-6 text-slate-900">{block?.text ?? 'Bolagets läge kunde inte läsas.'}</p>
        {complete ? <p className="mt-2 text-sm font-semibold text-amber-900">En avsändarprofil är fortfarande låst. Slutför godkännandet med en ny kontroll och provkörning för rollerna nedan.</p> : null}
        {options && options.ownChanges.length > 0 ? <p className="mt-2 text-sm font-semibold leading-6 text-amber-900">Ändrat sedan det senaste godkännandet: {changedText(options.ownChanges)}. Kontrollera ändringen innan du fortsätter.</p> : null}
        <p className="mt-2 text-sm leading-6 text-slate-700">
          Knappen kontrollerar bolaget, gör en provkörning och aktiverar det om allt är grönt. {held > 0
            ? <strong>Spärren har stoppat {held} meddelanden. De köas igen när bolaget aktiveras och kan då skickas.</strong>
            : <strong>Inget skickas.</strong>} När bolaget är i drift prövas varje meddelande för sig innan det sänds.
        </p>
      </div>

      <div>
        <h3 className="font-black text-slate-950">Roller som omfattas</h3>
        <p className="mt-1 text-sm text-slate-700">
          En roll kommer med bara om en superadmin har godkänt beviset från Edielportalen eller har intygat testet ovan. <Link href="/admin/ediel/readiness#nya-affarer" className="underline">Registrera och godkänn aktörstester</Link>
        </p>
        {options === null ? <p role="alert" className="mt-2 text-sm font-semibold text-red-800">Rollerna kunde inte läsas.</p>
          : options.capabilities.length === 0 ? <p className="mt-2 text-sm font-semibold text-amber-900">Bolaget har ingen roll som elhandlare eller energitjänsteföretag i produktion.</p> : (
            <ul className="mt-3 grid gap-3 md:grid-cols-2">
              {options.capabilities.map((item) => {
                // Bolagets energitjänst väntar på en egen mätvärdesväg. Då ska ingen ny rutt skapas för hand.
                const waits = item.actorRole === 'esco' && item.messageFamily === 'UTILTS' && Boolean(serviceWaits)
                return <li key={`${item.actorRole}|${item.messageFamily}`} className={`rounded-2xl border p-4 text-sm ${item.ready ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-amber-200 bg-amber-50 text-amber-950'}`}>
                  <p className="font-bold">{capabilityLabel(item)}: {item.ready ? 'omfattas' : waits ? 'väntar' : 'omfattas inte'}</p>
                  <p className="mt-1">Aktörstest: {item.actorTestMessage}</p>
                  {waits ? <p className="mt-1">{serviceWaits}</p> : item.missing.length > 0 ? <p className="mt-1">Saknas: {missingText(item.missing)}.</p> : null}
                  {!waits && item.missing.includes('production_route_missing') ? (
                    <p className="mt-1">
                      {item.messageFamily === 'UTILTS' ? 'Utan sändningsvägen kan bolaget inte sända eller hantera mätvärden i produktion. ' : ''}
                      <Link href={wizard} className="underline">Skapa sändningsvägen</Link>: välj bara {item.messageFamily === 'UTILTS' ? 'mätvärden' : 'avtalsärenden'} och spara. Gör det innan du godkänner, för en ny sändningsväg spärrar ett bolag i drift.
                    </p>
                  ) : null}
                </li>
              })}
            </ul>
          )}
      </div>

      {readiness && readiness.blockingIssues.length > 0 ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <h3 className="font-black">Det här måste rättas först</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5">{readiness.blockingIssues.map((issue) => <li key={issue.code}><strong>{issue.label}:</strong> {issue.message}</li>)}</ul>
        </div>
      ) : null}

      <form action={complete ? completeCompanyProductionApprovalAction : paused ? resumeCompanyProductionAction : approveCompanyProductionAction} className="max-w-xl space-y-3">
        <input type="hidden" name="company_id" value={companyId} />
        <input type="hidden" name="redirect_to" value={`/admin/platform/go-live/${companyId}`} />
        <ProductionChoiceFields options={options} />
        {held > 0 ? (
          <label className="flex items-start gap-2 text-sm font-semibold text-amber-950">
            <input type="checkbox" name="confirm_held_messages" value={options?.heldDigest ?? ''} required className="mt-1" />
            Jag har kontrollerat de {held} stoppade meddelandena och vill att de köas igen.
          </label>
        ) : null}
        {paused ? (
          <label className="block text-sm font-bold text-slate-950">Skriv RESUME PRODUCTION för att avsluta pausen
            <input name="confirmation" required autoComplete="off" className={SELECT} />
          </label>
        ) : null}
        {options && !options.mayActivate ? <p className="text-sm font-semibold text-amber-900">Bara en superadmin får sätta bolaget i drift.</p> : null}
        <ProductionApprovalButton disabled={!canApprove}
          label={complete ? 'Slutför godkännandet' : paused ? 'Återuppta' : block?.state === 'blocked' ? 'Häv spärren och aktivera' : 'Kontrollera och aktivera'}
        />
      </form>
    </section>
  )
}
