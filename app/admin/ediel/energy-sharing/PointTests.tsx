import { ENERGY_SHARING_POINT_TYPE_LABELS } from '@/lib/ediel/energySharing/manualCases'
import { pointTestState, type PointTest } from '@/lib/ediel/energySharing/pointTest'
import { registeredAssociation } from '@/lib/ediel/rulebook/registeredAssociation'
import { formatAdminDateTime } from '@/lib/ui/format'
import { savePointTest } from './point-test-actions'

type Point = { id: string; metering_point_id: string; point_type: string }
const field = 'block w-full rounded border px-2 py-1'
const labels = {
  undecided: 'Beslut om deltagande saknas',
  watch: 'Provrapport saknas',
  held: 'Kontrollera provunderlaget för punkten',
  observed: 'Provrapport registrerad',
  outside: 'Deltar inte',
}

export function PointTests({ companyId, caseId, points, tests, today }: {
  companyId: string; caseId: string; points: Point[]; tests: PointTest[]; today: string
}) {
  if (!points.length) return null
  const byPoint = new Map<string, PointTest>()
  for (const test of tests) {
    if (test.company_id === companyId && test.case_id === caseId) byPoint.set(test.point_id + test.environment, test)
  }
  return <section className="space-y-2 rounded border p-3 text-sm">
    <h3 className="font-semibold">Provrapporter per punkt</h3>
    <p>Bevakningen gäller från 1 april 2027. Registreringen aktiverar ingen tjänst och skickar inga meddelanden.</p>
    {points.map(point => {
      const type = point.point_type
      if (type !== 'uttag' && type !== 'inmatning') return <p key={point.id} role="alert">Kontrollera punkttypen för {point.metering_point_id}.</p>
      const label = ENERGY_SHARING_POINT_TYPE_LABELS[type]
      return <div key={point.id} className="space-y-2 border-t pt-2">
        <p className="font-medium">{label} · {point.metering_point_id}</p>
        <dl className="grid gap-2 sm:grid-cols-2">
          {(['test','production'] as const).map(env => {
            const row = byPoint.get(point.id + env) ?? null
            const status = pointTestState(row, type, today)
            const evidence = row?.evidence
            return <div key={env} className="break-words">
              <dt className="font-medium">{env === 'test' ? 'Test' : 'Produktion'}</dt>
              <dd>
                <p>{status === 'outside' && today < '2027-04-01' ? 'Bevakningen har inte börjat' : labels[status]}</p>
                {row && <p className="text-xs">Registrerat {formatAdminDateTime(row.recorded_at)}</p>}
                {typeof evidence?.scopeDecision === 'string' && <p>Deltagarbeslut {evidence.scopeDecision}</p>}
                {status === 'observed' && <><p>Rapport {String(evidence?.reference)}</p><p>Besked {String(evidence?.decision)}</p></>}
              </dd>
            </div>
          })}
        </dl>
        <details>
          <summary className="cursor-pointer font-medium">Registrera deltagande eller provrapport</summary>
          <form action={savePointTest} className="mt-2 grid gap-2 sm:grid-cols-2">
            <input type="hidden" name="companyId" value={companyId}/>
            <input type="hidden" name="caseId" value={caseId}/>
            <input type="hidden" name="pointId" value={point.id}/>
            <label>Miljö<select className={field} name="environment" required defaultValue="">
              <option value="" disabled>Välj miljö</option>
              <option value="test">Test</option><option value="production">Produktion</option>
            </select></label>
            <label>Vad gäller för punkten?<select className={field} name="mode" required defaultValue="">
              <option value="" disabled>Välj deltagande</option>
              <option value="outside">Deltar inte</option>
              <option value="watch">Deltar, inväntar rapport</option>
              <option value="report">Deltar, rapport finns</option>
            </select></label>
            <label className="sm:col-span-2">Referens till beslut om deltagande<input className={field} name="scopeDecision" required maxLength={256}/></label>
            <fieldset className="grid gap-2 rounded border p-2 sm:col-span-2 sm:grid-cols-2">
              <legend>Fyll i alla tre uppgifter endast om rapport finns</legend>
              <label>Rapportreferens<input className={field} name="reference" maxLength={256}/></label>
              <label>Besked enligt rapporten<input className={field} name="decision" maxLength={256}/></label>
              <label className="sm:col-span-2"><input type="checkbox" name="pointFunction" value={type === 'uttag' ? 'consumption' : 'production'}/>{' '}
                Jag har kontrollerat att provet gäller {type === 'uttag' ? 'uttag' : 'inmatning'} vid denna punkt, åtkomst till mätvärden per kvart för energidelning och versionerna {registeredAssociation('PRODAT','27-A')} och {registeredAssociation('APERAK','27-A')}.
              </label>
            </fieldset>
            <button type="submit" className="rounded border px-3 py-1 sm:col-span-2">Spara provunderlag</button>
          </form>
        </details>
      </div>
    })}
  </section>
}
