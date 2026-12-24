// r4456: TR.05, TR.06, TR.07, TR.19, TR.23, TR.24, TR.26, C08
import { addCalendarDays, stockholmDateTimeInputToUtc, strictIsoDate } from '@/lib/time/stockholm'
import { isSwedishWeekday } from '@/lib/time/withdrawalDeadline'

type TransportReview = {
  rule: string
  warning: string | null
  facts: Record<string, string | boolean | number>
}

// Manual observations only. A complete record cannot authorize transport or clear X01.
export function assessTransportReview(form: FormData): TransportReview {
  const facts: TransportReview['facts'] = {}
  function invalid(): never {
    throw new Error('Kontrollera att alla obligatoriska värden är ifyllda och har rätt format.')
  }
  function field(key: string): string {
    const values = form.getAll(key)
    if (values.length !== 1 || typeof values[0] !== 'string') return invalid()
    const value = values[0].trim()
    if (!value || value.length > 100) return invalid()
    return value
  }
  function observations(...keys: string[]): boolean {
    for (const key of keys) {
      if (form.has(key) && field(key) !== 'on') invalid()
      facts[key] = form.has(key)
    }
    return keys.every(key => facts[key] === true)
  }
  const rule = field('rule')
  let warning: string | null = null
  switch (rule) {
    case 'TR.05':
      if (!observations('spfPassed')) warning = 'Utred varför avsändarens SPF-kontroll inte är godkänd.'
      break
    case 'TR.06': {
      const notice = facts.noticeDate = strictIsoDate(field('noticeDate'), 'Aviseringsdatum')
      const change = facts.changeDate = strictIsoDate(field('changeDate'), 'Bytesdatum')
      const issues = []
      if (addCalendarDays(notice, 14) > change) issues.push('För kort framförhållning för adressbytet.')
      if (!isSwedishWeekday(change)) issues.push('Planera om bytet till en vardag.')
      if (!observations('bothAccepted')) issues.push('Verifiera mottagningen på både den gamla och den nya adressen.')
      warning = issues.join(' ') || null
      break
    }
    case 'TR.07':
      if (!observations('prodatSingle', 'utiltsSingle', 'portalMatched')) {
        warning = 'Stäm av adresserna för PRODAT och UTILTS var för sig mot portalen.'
      }
      break
    case 'TR.19':
      if (!observations('newestFirst', 'newestPassed', 'olderPassed')) {
        warning = 'Kontrollera provresultatet för båda certifikaten och i vilken ordning de provades.'
      }
      break
    case 'TR.23': {
      const days = field('logDays')
      if (!/^\d+$/.test(days) || !Number.isSafeInteger(Number(days))) invalid()
      facts.logDays = Number(days)
      if (!observations('reconstructed', 'timestampLogged', 'partiesLogged', 'interchangeLogged', 'typeLogged', 'receiptLogged')
        || facts.logDays < 30) {
        warning = 'Verifiera att det går att följa en hel utväxling i loggen även efter 30 dagar.'
      }
      break
    }
    case 'TR.24': {
      const offset = field('offsetSeconds')
      if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(offset) || !Number.isFinite(Number(offset))) invalid()
      facts.offsetSeconds = Number(offset)
      if (!observations('atomicSource') || Math.abs(facts.offsetSeconds) > 2) {
        warning = 'Kontrollera tidkällan och åtgärda avvikelser över två sekunder.'
      }
      break
    }
    case 'TR.26':
      if (!observations('certContact', 'techContact', 'addressesCurrent')) {
        warning = 'Uppdatera bolagets kontaktpersoner och adresser i portalen.'
      }
      break
    case 'C08': {
      for (const key of ['certRef', 'listRef', 'sourceRef', 'trustVersion', 'party']) {
        const ref = field(key)
        if (!/^[A-Za-z0-9._:-]+$/.test(ref) || !/[A-Za-z0-9]/.test(ref)) invalid()
        facts[key] = ref
      }
      const checksum = field('listChecksum')
      if (!/^[0-9a-f]{64}$/i.test(checksum)) invalid()
      facts.listChecksum = checksum.toLowerCase()
      const environment = field('environment')
      const outcome = field('outcome')
      if (!['test', 'production'].includes(environment) || !['good', 'revoked', 'unknown', 'error'].includes(outcome)) invalid()
      facts.environment = environment
      facts.outcome = outcome
      const time = (key: string) => {
        const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::([0-5]\d))?$/.exec(field(key))
        if (!parts) return invalid()
        const minute = stockholmDateTimeInputToUtc(parts[1], null)
        const instant = new Date(Date.parse(minute) + Number(parts[2] ?? 0) * 1000).toISOString()
        facts[key] = instant
        return instant
      }
      const start = time('thisUpdate')
      const end = time('nextUpdate')
      const fetched = time('fetchedAt')
      const checked = time('checkedAt')
      if (outcome !== 'good') warning = 'Följ upp utfallet för det berörda certifikatet.'
      else if (start > fetched || fetched > checked || checked >= end) {
        warning = 'Kontrollera spärrlistans giltighet och tidpunkterna för hämtning och prövning.'
      }
      break
    }
    default:
      throw new Error('Välj en transportkontroll i listan.')
  }
  return { rule, warning, facts }
}
