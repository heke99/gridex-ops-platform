import type { UtiltsReviewFinding } from '@/lib/ediel/utilts/reviewLog'

const descriptions: Record<UtiltsReviewFinding['problem'], string> = {
  missing: 'Uppgiften saknas.',
  duplicate: 'Uppgiften förekommer flera gånger.',
  code: 'Koden är inte tillåten här.',
  list: 'Kontrollera kodlistan.',
  agency: 'Kontrollera kodlistans utgivare.',
  checksum: 'Kontrollsiffran stämmer inte.',
  format: 'Uppgiften har fel format.',
  mixed: 'Meddelandet har flera olika anledningar.',
  settlement: 'Kontrollera avräkningsmetoden.',
  agreement: 'Kontrollera vad parterna har avtalat.',
  role: 'Kontrollera mottagarens roll.',
  invalid_resolution: 'Upplösningen är felaktig eller tvetydig.',
  hourly_agreement_unverified: 'Kontrollera avtalet om timvärden.',
  invalid_quality: 'Kontrollera kvaliteten för det enskilda mätvärdet.',
  register_required: 'Mätarställningen saknar ett entydigt register.',
  E97: 'Maxeffekten är noll.',
  E90: 'Maxeffekten överskrider den dokumenterade gränsen.',
  quantity_limit_unverified: 'Kontrollera vilken gräns som gäller för maxeffekten.',
  missing_peak: 'Maxeffekten saknas.',
  invalid_peak: 'Maxeffekten har fel format.',
}

/** Svar som skulle ha avvisat nätägarens fil. */
const REJECTION = /^(?:APERAK 4[12]|UTILTS-ERR E9[07])$/

function position(name: string, index: unknown) {
  return typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 ? name + ' ' + (index + 1) : null
}

function finding(item: Partial<UtiltsReviewFinding> | null, i: number, showCodes: boolean) {
  if (!item || typeof item.rule !== 'string' || !['NY.05','NY.29','F04','F05','F07','F08','F19'].includes(item.rule)
    || typeof item.field !== 'string' || !/^(?:\d{3}[a-z]?|NAD\/3035|QTY\/606[03])$/.test(item.field)
    || typeof item.problem !== 'string' || !Object.hasOwn(descriptions, item.problem)) return null
  const location = [position('Meddelande', item.messageIndex), position('transaktion', item.transactionIndex),
    position('mätvärde', item.observationIndex)].filter(Boolean).join(' · ')
  const response = item.status === 'error' && item.response && REJECTION.test(item.response)
    ? 'Skulle ge ett avslag till nätägaren' : 'Bara en notering'
  return <li key={i}>
    <strong>{descriptions[item.problem]}</strong> · {response}
    {location ? <p>{location}</p> : null}
    {showCodes ? <details><summary>Teknisk detalj</summary><p>{item.rule} · fält {item.field}</p></details> : null}
  </li>
}

export function UtiltsFindings({ outcome, showCodes }: { outcome: Record<string, unknown>; showCodes: boolean }) {
  if (outcome.result !== 'utilts_code_review' || outcome.mode !== 'logg' || !Array.isArray(outcome.findings)) return null
  return <div className="space-y-2 text-sm">
    <p>Kontrollerna körs i loggläge. De påverkar inte svaret till avsändaren.</p>
    <ul className="space-y-2 border-l-2 pl-3">{outcome.findings.map((item, i) => finding(item, i, showCodes))}</ul>
  </div>
}
