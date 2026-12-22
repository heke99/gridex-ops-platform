'use client'

import Link from 'next/link'
import { useState } from 'react'
import { parseSwedishAnnualKwh, reviewLastResortQuantity, type LastResortScenario } from '@/lib/ediel/rulebook/lastResort'

const guidance = {
  invalid_date: 'Ange ett giltigt datum för begäran eller anmälan.',
  outside_period: 'Reglerna om sistahandsleverans gäller från 1 juli 2027. Pröva tidigare regler för den här dagen.',
  injection: 'Årsgränsen för uttag gäller inte inmatning. Pröva anmälan och informera producenten så snart som möjligt. Utred meddelandetypen separat.',
  unknown: 'Mängdvillkoret kan inte bedömas. Ange en styrkt årsprognos i kWh utan tusentalsavgränsare.',
  request_below: 'Mängdvillkoret i 12 kap. 4 § är uppfyllt. Kontrollera uttagspunkt, område, publicerat uppdrag, begäran och ersättning. Dokumentera användarens val ur det marknadsförda utbudet.',
  request_limit: 'Mängdvillkoret i 12 kap. 4 § är inte uppfyllt. Pröva ett eventuellt frivilligt avtal separat.',
  choice_below: 'Mängdvillkoret för fritt avtalsval i 11 kap. 30 § är uppfyllt. Kontrollera övriga villkor och dokumentera användarens val ur det marknadsförda utbudet.',
  choice_limit: 'Mängdvillkoret för fritt avtalsval i 11 kap. 30 § är inte uppfyllt. Pröva övriga avtalsvillkor och informationsskyldigheten.',
}
const control = 'mt-1 block min-h-11 w-full min-w-0 rounded-md border border-slate-400 bg-white px-3 text-base focus-visible:outline-2'

export default function LastResortGuide() {
  const [day, setDay] = useState('')
  const [scenario, setScenario] = useState<LastResortScenario>('request')
  const [forecast, setForecast] = useState('')
  const amount = parseSwedishAnnualKwh(forecast)
  const result = reviewLastResortQuantity(day, scenario, amount)
  return (
    <details className="mb-6 rounded-xl border border-slate-300 bg-slate-50 text-sm text-slate-900">
      <summary className="cursor-pointer p-4 font-semibold focus-visible:outline-2">Pröva årsgränsen för sistahandsleverans</summary>
      <div className="space-y-4 px-4 pb-4">
        <p>Från 1 juli 2027 gäller gränsen under 100 000 kWh. Beräkningen görs lokalt och sparas inte.
          Den verifierar inga avtal eller mandat och skickar inga meddelanden.
          Registrera en verklig begäran eller anmälan under <Link className="underline" href="/admin/ediel/last-resort">Sistahandsleverans</Link>.</p>
        <label className="block font-medium">Händelse
          <select className={control} value={scenario} onChange={event => {
            setScenario(event.target.value as LastResortScenario)
            setForecast('')
            setDay('')
          }}>
            <option value="request">Begäran om leverans</option>
            <option value="takeover">Övertagande av uttag</option>
            <option value="injection">Övertagande av inmatning</option>
          </select>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="min-w-0 font-medium">Händelsedag
            <input type="date" autoComplete="off" className={control} value={day} onChange={event => setDay(event.target.value)} />
          </label>
          {scenario !== 'injection' && <label className="min-w-0 font-medium">Förväntad årsförbrukning (kWh)
            <input type="text" inputMode="decimal" autoComplete="off" aria-describedby="last-resort-format" placeholder="Exempelvis 99999,5"
              className={control} value={forecast} onChange={event => setForecast(event.target.value)} />
            <span id="last-resort-format" className="mt-1 block font-normal">Använd komma för decimaler. Skriv utan tusentalsavgränsare.</span>
          </label>}
        </div>
        <div role="status" className="space-y-2 rounded-lg border-l-4 border-teal-700 bg-white p-3">
          {amount !== null && scenario !== 'injection' &&
            <p className="break-all font-semibold">Tolkat värde {amount.replace('.', ',')} kWh</p>}
          <p>{guidance[result]}</p>
          {result !== 'invalid_date' && result !== 'outside_period' && result !== 'injection' &&
            <p>Pröva övertagande enligt 11 kap. 28 § separat, oavsett årsförbrukning. Informera användaren så snart som möjligt vid övertagande.</p>}
        </div>
        <button type="button" className="min-h-11 rounded-md border border-slate-400 bg-white px-4 font-medium"
          onClick={() => { setScenario('request'); setDay(''); setForecast('') }}>Rensa beräkningen</button>
      </div>
    </details>
  )
}
