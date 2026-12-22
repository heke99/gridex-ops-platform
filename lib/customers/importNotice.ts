import { MAX_NOTICE_DAYS } from '@/lib/customer-contracts/contractTerm'

/**
 * The notice period of an imported customer row. The unit is read, never guessed or converted:
 * - `notice_months` / `notice_days`: the column itself states the unit, a plain number is enough;
 * - `notice_period`: the column has no single unit ("Uppsägningstid", "Uppsägningstid (mån/dagar)"), so the value must state it.
 * - any other `uppsagningstid…` column ("… nuvarande leverantör") may be about something else than the
 *   new contract and is never used.
 * Anything else is a `problem` for manual review, and neither days nor months are returned.
 */
export type ImportNotice = { days: number | null; months: number | null; problem: string | null }

type Unit = 'days' | 'months'

const VALUE = /^(\d{1,4})\s*(?:(dag(?:ar)?|dgr)|(mån(?:ad(?:er)?)?|man(?:ad(?:er)?)?))?s?\.?(?:\s+uppsägningstid)?$/i

const UNCLEAR_COLUMN = /^uppsagningstid[_-]?./
/** Only words about the amount and its unit; "mån/dagar" arrives as "mandagar" (the header loses its slash). */
const UNIT_WORDS = /^(?:(?:manader|manad|man|dagar|dag|dgr|enhet|antal|eller|och|i) ?)+$/

/** The canonical column for a normalized header (å, ä and ö already replaced); null for other headers. */
export function importNoticeColumn(header: string): 'notice_days' | 'notice_months' | 'notice_period' | null {
  const rest = /^uppsagningstid(.*)$/.exec(header)?.[1].replace(/[_-]+/g, ' ').trim()
  if (rest === undefined) return null
  if (rest === '') return 'notice_period'
  if (/^(i )?(antal )?man(ad(er)?)?$/.test(rest)) return 'notice_months'
  if (/^(i )?(antal )?(dag(ar)?|dgr)$/.test(rest)) return 'notice_days'
  // Both units, "enhet" or "antal": no single unit, so the value decides. Free words keep their own
  // column, which readImportNotice sends to review.
  return UNIT_WORDS.test(rest) ? 'notice_period' : null
}

/**
 * Puts a cell in the row. Several columns may state the notice period ("antal" and "enhet", or two
 * periods): their texts are joined, so a second column never overwrites the first. "30" and
 * "dagar" read as "30 dagar"; two periods cannot be read and are reviewed.
 */
export function setImportCell(row: Record<string, string>, header: string, value: string): void {
  const joins = header === 'notice_period' || header === 'notice_months' || header === 'notice_days' || UNCLEAR_COLUMN.test(header)
  row[header] = joins && row[header] ? `${row[header]} ${value}`.trim() : value
}

function read(text: string, columnUnit: Unit | null): { unit: Unit; value: number } | null {
  const match = VALUE.exec(text)
  if (!match) return null
  const stated: Unit | null = match[2] ? 'days' : match[3] ? 'months' : null
  const unit = stated ?? columnUnit
  if (!unit || (stated && columnUnit && stated !== columnUnit)) return null
  const value = Number(match[1])
  return unit === 'days' && value > MAX_NOTICE_DAYS ? null : { unit, value }
}

export function readImportNotice(row: Record<string, string>): ImportNotice {
  const unclear = Object.entries(row)
    .filter(([column, value]) => UNCLEAR_COLUMN.test(column) && String(value ?? '').trim())
    .map(([column, value]) => `Kolumnen "${column.replace(/[_-]+/g, ' ')}" ("${String(value).trim()}")`)
  if (unclear.length > 0) {
    return { days: null, months: null, problem: `${unclear.join(' och ')} kan gälla något annat än det nya avtalets uppsägningstid och används inte. Skriv det nya avtalets uppsägningstid i kolumnen "Uppsägningstid", till exempel "1 månad" eller "30 dagar", och ta bort den andra kolumnen.` }
  }
  const stated = ([['notice_period', null], ['notice_months', 'months'], ['notice_days', 'days']] as const)
    .map(([column, unit]) => ({ text: String(row[column] ?? '').trim(), unit }))
    .filter((entry) => entry.text)
  if (stated.length === 0) return { days: null, months: null, problem: null }
  if (stated.length > 1) {
    return { days: null, months: null, problem: `Uppsägningstiden är angiven flera gånger (både "${stated.map((entry) => entry.text).join('" och "')}"). Ange den en gång, i månader eller dagar.` }
  }
  const [{ text, unit }] = stated
  const notice = read(text, unit)
  if (!notice) {
    return { days: null, months: null, problem: `Uppsägningstiden "${text}" kan inte tolkas säkert. Skriv med enhet, till exempel "1 månad" eller "30 dagar".` }
  }
  return { days: notice.unit === 'days' ? notice.value : null, months: notice.unit === 'months' ? notice.value : null, problem: null }
}
