// Kalenderdatum och dygnsgränser i Europe/Stockholm för Ediel-regelregistret.
// Filen importerar ingenting utanför lib/ediel/rules.

export type IsoDatum = `${number}-${number}-${number}`

const ISO_DATUM = /^(\d{4})-(\d{2})-(\d{2})$/
const DAG_MS = 24 * 60 * 60 * 1000

const STOCKHOLM = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Stockholm',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

/** Tolkar en tidpunkt. Ogiltiga värden ger fel i stället för ett tyst NaN. */
export function toInstant(value: Date | string): Date {
  const instant = value instanceof Date ? new Date(value.getTime()) : new Date(value)
  if (Number.isNaN(instant.getTime())) throw new Error(`ediel_rule_invalid_instant:${String(value)}`)
  return instant
}

export function assertIsoDatum(datum: string): IsoDatum {
  const match = ISO_DATUM.exec(datum)
  if (!match) throw new Error(`ediel_rule_invalid_date:${datum}`)
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  if (utc.toISOString().slice(0, 10) !== datum) throw new Error(`ediel_rule_invalid_date:${datum}`)
  return datum as IsoDatum
}

function parts(at: Date): Record<string, number> {
  const result: Record<string, number> = {}
  for (const part of STOCKHOLM.formatToParts(at)) {
    if (part.type !== 'literal') result[part.type] = Number(part.value)
  }
  return result
}

/** Kalenderdatumet i Stockholm för en tidpunkt. */
export function stockholmDatum(at: Date | string): IsoDatum {
  const p = parts(toInstant(at))
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${p.year}-${pad(p.month)}-${pad(p.day)}` as IsoDatum
}

function offsetMs(at: Date): number {
  const p = parts(at)
  const local = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return local - Math.floor(at.getTime() / 1000) * 1000
}

/** Tidpunkten för midnatt i Stockholm vid dygnets början. */
export function stockholmMidnatt(datum: string): Date {
  const [year, month, day] = assertIsoDatum(datum).split('-').map(Number)
  const guess = Date.UTC(year, month - 1, day)
  const first = guess - offsetMs(new Date(guess))
  return new Date(guess - offsetMs(new Date(first)))
}

/** Sista millisekunden av dygnet i Stockholm (inklusiv gräns för en dagsfrist). */
export function stockholmDygnSlut(datum: string): Date {
  return new Date(stockholmMidnatt(addDays(datum, 1)).getTime() - 1)
}

export function addDays(datum: string, days: number): IsoDatum {
  const [year, month, day] = assertIsoDatum(datum).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day) + days * DAG_MS).toISOString().slice(0, 10) as IsoDatum
}

/** 0 = söndag, 6 = lördag. */
export function weekday(datum: string): number {
  const [year, month, day] = assertIsoDatum(datum).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}
