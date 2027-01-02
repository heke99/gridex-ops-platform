import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import { readMonthlyDraftSettings } from '@/lib/billing/monthlyDraftSettings'
import { setMonthlyDraftsAction } from './monthly-draft-actions'

export default async function MonthlyDraftSettings({ companyId, actorUserId }: { companyId: string; actorUserId: string }) {
  const settings = await readMonthlyDraftSettings(companyId, actorUserId).catch(() => undefined)
  if (settings === null) return null
  if (!settings) return <p role="alert">{adminProblem('GX-COMPANIES-D30', 'Inställningen för månadsfakturering kunde inte läsas. Ladda om bolagskortet.')}</p>
  const { version, enabled, active, needsIntegration, needsRenewal } = settings
  const paused = !active || needsIntegration || needsRenewal
  return (
    <section id="monthly-drafts" className="space-y-3 rounded-3xl border border-slate-200 bg-white p-6 text-sm shadow-sm">
      <h2 className="text-lg font-bold">Månadsfakturering</h2>
      <p>För det här bolaget är månadsfaktureringen <strong>{!enabled ? 'av' : paused ? 'pausad' : 'på'}</strong>.</p>
      <p>Nästa körning förbereder endast utkast för föregående månad när funktionen är på.
        Ingen fakturaavgift tas ut. Du behöver granska och godkänna fakturorna innan de kan skickas.</p>
      {settings.internal && <p>Utan fakturapartner visas interna utkast under Fakturor. De kan varken godkännas eller skickas.</p>}
      {!active ? <p>Bolaget behöver vara aktivt.</p> : needsIntegration ? (
        <p>Kontrollera bolagets godkända fakturaleverantör och miljö under{' '}
          <Link className="underline" href="/admin/billing/integrations">Fakturering och integrationer</Link>.</p>
      ) : needsRenewal ? <p>Stäng av och slå på igen för att bekräfta bolagets nuvarande fakturainställningar.</p> : null}
      {(enabled || !paused) && (
        <form action={setMonthlyDraftsAction.bind(null, companyId, version, !enabled)}>
          <button type="submit" className="rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white">
            {enabled ? 'Stäng av månadsfakturering' : 'Slå på månadsfakturering'}
          </button>
        </form>
      )}
    </section>
  )
}
