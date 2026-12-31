import { addCalendarDays, stockholmDateForInstant, stockholmDateTimeInputValue } from '@/lib/time/stockholm'
import { spanText, type Resolution, type Span } from './mailText'
import type { MeteringTable } from './readFile'

export type ProposalIssue = { severity: 'stopp' | 'varning'; text: string }
export type ProposalRow = { start: string; end: string; kwh: string }
export type Proposal = { rows: ProposalRow[]; issues: ProposalIssue[] }

const HOUR = 3_600_000
const MAX_STEP: Record<Resolution, number> = { quarter_hour: 900_000, hour: HOUR, day: 25 * HOUR, month: 32 * 24 * HOUR }
const HEADERS = {
  start: /^(från|fr\.?\s?o\.?\s?m\.?|start|starttid|startdatum|period\s?start|från (datum|tid|och med))$/,
  end: /^(till|t\.?\s?o\.?\s?m\.?|slut|sluttid|slutdatum|stopp|period\s?slut|till (datum|tid|och med))$/,
  stamp: /^(datum\s?(\/|och|&|-)?\s?(tid|klockslag)|tidpunkt|tidsstämpel|tid|datum|period|månad|dag)$/,
  clock: /^(tid|klockslag|kl\.?|timme)$/,
  value: /^(förbrukning|mätvärde|mätvärden|värde|energi|kvantitet|volym|mängd|produktion|inmatning|uttag|kwh|mwh|wh)$/,
  unit: /^(enhet|mätenhet)$/,
  facility: /^(anläggning|anläggningar|anläggnings[- ]?(id|nummer|nr)|mätpunkt|mätpunkts?[- ]?(id|nummer|nr))$/,
  quality: /^(kvalitet|kvalitetskod|status|värdestatus)$/,
} as const
type Role = keyof typeof HEADERS
const FACTOR: Record<string, number> = { wh: -3, kwh: 0, mwh: 3 }
const normal = (cell: string) => cell.toLowerCase().replace(/[:*]/g, ' ').replace(/\s+/g, ' ').trim()
const digits = (value: string) => value.replace(/[\s-]/g, '')
const unitIn = (cell: string) => /(?:^|[^a-zåäö])(kwh|mwh|wh)(?:$|[^a-zåäö])/i.exec(cell)?.[1].toLowerCase() ?? null
/** Rubriken utan enhet och tidszon inom parentes: "Förbrukning (kWh)" blir "förbrukning". */
const label = (cell: string) => normal(cell.replace(/[([][^)\]]*[)\]]/g, ' ').replace(/^(.+?)[,\s]+(kwh|mwh|wh)$/i, '$1'))

function kwh(text: string, commaDecimals: boolean, factor: number): string | null {
  let value = text.replace(/[\s\u00a0\u202f']/g, '')
  if (commaDecimals) {
    if (!/^-?(\d+|\d{1,3}(\.\d{3})+)(,\d+)?$/.test(value)) return null
    value = value.replace(/\./g, '').replace(',', '.')
  }
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value)
  if (!match) return null
  // Enheten byts genom att flytta decimaltecknet, inte genom att räkna med avrundning.
  const fraction = match[3] ?? ''
  let whole = match[2], rest = fraction
  if (factor > 0) { rest = rest.padEnd(factor, '0'); whole += rest.slice(0, factor); rest = rest.slice(factor) }
  if (factor < 0) { whole = whole.padStart(-factor + 1, '0'); rest = whole.slice(factor) + rest; whole = whole.slice(0, factor) }
  rest = rest.replace(/0+$/, '')
  return `${match[1]}${whole.replace(/^0+(?=\d)/, '')}${rest ? `.${rest}` : ''}`
}

type Wall = { date: string; minutes: number | null; offset: number | null }
function readWall(raw: string, clockCell: string | null): Wall | null {
  const text = raw.trim()
  let match = /^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})(?:[T ]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2})(?:\.0+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/.exec(text)
  if (!match) { const month = /^(\d{4})-?(\d{2})$/.exec(text); if (month) match = [text, month[1], month[2], '01'] as unknown as RegExpExecArray }
  if (!match) return null
  const date = `${match[1]}-${match[2]}-${match[3]}`
  if (new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) return null
  let minutes = match[4] === undefined ? null : Number(match[4]) * 60 + Number(match[5])
  if (match[6] && match[6] !== '00') return null
  if (clockCell) {
    if (minutes !== null && minutes !== 0) return null
    const clock = /^(?:\d{4}-\d{2}-\d{2} )?(\d{1,2})(?:[:.](\d{2}))(?:[:.]00)?$/.exec(clockCell.trim())
    if (!clock) return null
    minutes = Number(clock[1]) * 60 + Number(clock[2])
  }
  if (minutes !== null && (minutes > 1440 || minutes % 60 > 59)) return null
  const zone = match[7]
  return { date, minutes, offset: !zone ? null : zone === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2))) }
}

/** Alla ögonblick som visar den här klocktiden i Sverige: inget (klockan ställs fram), ett eller två (klockan ställs bak). */
function swedishInstants(date: string, minutes: number): number[] {
  const day = minutes === 1440 ? addCalendarDays(date, 1) : date, at = minutes === 1440 ? 0 : minutes
  const wanted = `${day}T${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`
  const utc = Date.parse(`${wanted}:00Z`)
  return [utc - 2 * HOUR, utc - HOUR].filter(candidate => stockholmDateTimeInputValue(new Date(candidate)) === wanted)
}

/** Tidigare nivå för anläggningen, i kWh per dygn. */
export type Level = { perDay: number; from: 'values' | 'annual' } | null
const DAY = 24 * HOUR
const FED_IN = /^(produktion|inmatning)$/, TAKEN_OUT = /^(förbrukning|uttag)$/

/** Läser en tabell till ett förslag. Funktionen gissar inte: är något oklart blir det ett stopp med förklaring. */
export function buildProposal(input: { tables: readonly MeteringTable[]; facilityIds: readonly string[]; periodStart: string; periodEnd: string; resolution: Resolution; production?: boolean; level?: Level }): Proposal {
  const issues: ProposalIssue[] = []
  const stop = (text: string) => { if (!issues.some(issue => issue.text === text)) issues.push({ severity: 'stopp', text }) }
  const warn = (text: string) => { if (!issues.some(issue => issue.text === text)) issues.push({ severity: 'varning', text }) }
  const failed = (text: string): Proposal => { stop(text); return { rows: [], issues } }

  const candidates = input.tables.flatMap(table => table.rows.slice(0, 40).flatMap((row, index) => {
    const labels = row.map(label)
    const at = (role: Role) => labels.flatMap((text, column) => HEADERS[role].test(text) ? [column] : [])
    return (at('start').length || at('stamp').length) && at('value').length ? [{ table, index, at, row }] : []
  }).slice(0, 1))
  if (!candidates.length) return failed('Filen saknar en tydlig rubrikrad med tid och värde.')
  if (candidates.length > 1) return failed('Filen har flera blad med värden. Det går inte att avgöra vilket som gäller.')
  const { table, index: headerIndex, at, row: header } = candidates[0]
  const opposite = input.production ? TAKEN_OUT : FED_IN
  const values = at('value').filter(column => !opposite.test(label(header[column])))
  if (!values.length) return failed(input.production ? 'Filen har förbrukning, men anläggningen ska ha inmatning.' : 'Filen har inmatning, men anläggningen ska ha förbrukning.')
  if (values.length > 1) return failed('Filen har flera kolumner med värden. Det går inte att avgöra vilken som gäller.')
  const valueColumn = values[0], startColumn = at('start')[0] ?? null, endColumn = at('end')[0] ?? null
  const stampColumn = startColumn ?? at('stamp')[0], clockColumn = startColumn === null ? at('clock').find(column => column !== stampColumn) ?? null : null
  const unitColumn = at('unit')[0] ?? null, facilityColumn = at('facility')[0] ?? null, qualityColumn = at('quality')[0] ?? null
  const preamble = table.rows.slice(0, headerIndex)

  // Anläggningen ska stämma innan något annat läses.
  const ours = new Set(input.facilityIds.map(digits).filter(Boolean))
  const named = preamble.flatMap(cells => cells.flatMap((cell, column) => {
    const inline = /^(.*?):\s*([\d\s-]{6,})$/.exec(cell)
    if (inline && HEADERS.facility.test(normal(inline[1]))) return [digits(inline[2])]
    return HEADERS.facility.test(normal(cell)) && cells[column + 1] ? [digits(cells[column + 1])] : []
  }))
  if (named.some(id => !ours.has(id))) return failed('Filen gäller en annan anläggning.')
  let body = table.rows.slice(headerIndex + 1).filter(cells => cells.some(cell => cell.trim()))
  if (table.comma) {
    // Med komma mellan cellerna delas 812,4 i två celler. Då går det inte att veta vad värdet är.
    const width = header.findLastIndex(cell => cell.trim()) + 1
    if (body.some(cells => cells.slice(width).some(cell => cell.trim()))) return failed('Raderna har fler värden än rubriken. Filen använder troligen komma både mellan kolumnerna och som decimaltecken. Be om en fil med semikolon.')
    if (valueColumn + 1 < width && body.every(cells => /^\d+$/.test(cells[valueColumn] ?? '') && /^\d+$/.test(cells[valueColumn + 1] ?? ''))) return failed('Det går inte att avgöra om värdena i filen har decimaler. Be om en fil med semikolon.')
  }
  if (facilityColumn !== null) {
    const own = body.filter(cells => ours.has(digits(cells[facilityColumn] ?? '')))
    const other = body.filter(cells => cells[facilityColumn]?.trim() && !ours.has(digits(cells[facilityColumn])))
    if (!own.length && other.some(cells => /^\d{6,}$/.test(digits(cells[facilityColumn])))) return failed('Filen gäller en annan anläggning.')
    if (!own.length) return failed('Anläggnings-id i filen går inte att läsa.')
    if (other.length) warn('Filen innehåller även andra anläggningar. Bara raderna för den här anläggningen har lästs.')
    if (own.length + other.length < body.length) warn('Några rader saknar anläggnings-id och har inte lästs.')
    body = own
  } else if (!named.length) warn('Filen säger inte vilken anläggning den gäller. Kontrollera det innan du godkänner.')

  const context = [...preamble.flat(), ...header].join(' ')
  const utc = /\butc\b(?!\s*[+-])/i.test(context), standard = /normaltid|vintertid|\bcet\b(?!\s*\/)|\b(?:utc|gmt)\s*\+\s*0?1(?![\d])/i.test(context)
  if (utc && standard) return failed('Filen anger två olika tidszoner.')
  const fixedOffset = utc ? 0 : standard ? 60 : null

  const headerUnit = unitIn(header[valueColumn]) ?? preamble.flat().map((cell, i, all) => HEADERS.unit.test(normal(cell)) ? unitIn(all[i + 1] ?? '') : /^enhet\s*:/i.test(cell) ? unitIn(cell) : null).find(Boolean) ?? null
  const commaDecimals = body.some(cells => (cells[valueColumn] ?? '').includes(','))
  const dotted = body.map(cells => (cells[valueColumn] ?? '').trim()).filter(value => value.includes('.'))
  if (!commaDecimals && dotted.length && dotted.every(value => /^\d+\.\d{3}$/.test(value)) && dotted.some(value => /^[1-9]\d{0,2}\./.test(value))) {
    warn(`Filen har värden som ${dotted.find(value => /^[1-9]\d{0,2}\./.test(value))}. Punkten har lästs som decimaltecken men kan betyda tusental. Jämför med originalfilen.`)
  }
  type Reading = { start: Wall; end: Wall | null; value: string }
  const readings: Reading[] = []
  let blanks = 0
  for (const cells of body) {
    const cell = (column: number | null) => column === null ? '' : (cells[column] ?? '').trim()
    if (/^(summa|totalt?|medel|max|min)\b/i.test(cells.find(text => text.trim()) ?? '')) { warn('En summarad i filen har hoppats över.'); continue }
    const rawValue = cell(valueColumn)
    if (!rawValue || rawValue === '-') { blanks += 1; continue }
    const start = readWall(cell(stampColumn), clockColumn === null ? null : cell(clockColumn))
    const end = endColumn === null ? null : readWall(cell(endColumn), null)
    if (!start || endColumn !== null && !end) return failed('En eller flera tider i filen går inte att läsa.')
    const unit = (unitColumn === null ? null : unitIn(cell(unitColumn))) ?? (unitColumn !== null && cell(unitColumn) ? 'okänd' : headerUnit)
    if (!unit) return failed('Filen anger ingen enhet. Den måste vara Wh, kWh eller MWh.')
    if (!(unit in FACTOR)) return failed('Filen har en enhet som inte är Wh, kWh eller MWh.')
    const value = kwh(rawValue, commaDecimals, FACTOR[unit])
    if (value === null) return failed('Ett eller flera värden i filen går inte att läsa.')
    if (value.startsWith('-') && !/^-0(\.0*)?$/.test(value)) return failed('Filen innehåller negativa värden.')
    if (/beräkn|estim|uppskatt|prelim/i.test(cell(qualityColumn))) warn('Nätägaren har märkt några värden som beräknade eller preliminära.')
    readings.push({ start, end, value })
  }
  if (blanks) warn(blanks === 1 ? 'En rad saknar värde.' : `${blanks} rader saknar värde.`)
  if (!readings.length) return failed('Filen innehåller inga värden.')
  if (readings.length > 1 && `${readings[0].start.date}${readings[0].start.minutes ?? 0}` > `${readings.at(-1)!.start.date}${readings.at(-1)!.start.minutes ?? 0}`) readings.reverse()

  const dateOnly = readings.every(r => !r.start.minutes && r.start.offset === null && (!r.end || (!r.end.minutes && r.end.offset === null)))
  type Interval = { start: number; end: number; value: string }
  const intervals: Interval[] = []
  let unclearHour = false
  const midnight = (date: string) => fixedOffset === null ? swedishInstants(date, 0)[0] : Date.parse(`${date}T00:00:00Z`) - fixedOffset * 60_000
  if (dateOnly) {
    const monthly = readings.every(r => r.start.date.endsWith('-01')) && (readings.length > 1 || input.resolution === 'month' && stockholmDateForInstant(input.periodStart) === readings[0].start.date)
    for (const { start, end, value } of readings) {
      let until: string
      if (end) {
        const next = addCalendarDays(end.date, 1)
        until = end.date <= start.date || (monthly && !end.date.endsWith('-01')) ? next : end.date
        if (end.date < start.date) return failed('En rad i filen slutar före den börjar.')
      } else until = monthly ? `${addCalendarDays(start.date, 31).slice(0, 7)}-01` : addCalendarDays(start.date, 1)
      intervals.push({ start: midnight(start.date), end: midnight(until), value })
    }
  } else {
    const resolver = () => {
      let previous = -Infinity
      const seen = new Map<number, number>()
      return (wall: Wall): number | null => {
        const minutes = wall.minutes ?? 0, offset = wall.offset ?? fixedOffset
        let options = offset === null ? swedishInstants(wall.date, minutes) : [Date.parse(`${wall.date}T00:00:00Z`) + (minutes - offset) * 60_000]
        if (!options.length) return null
        if (options.length === 2) {
          // Timmen som finns två gånger: första gången är sommartid, andra gången vintertid.
          const later = options.filter(option => option > previous)
          options = later.length ? later : [options[1]]
          seen.set(options[0], (seen.get(options[0]) ?? 0) + 1)
        }
        previous = options[0]
        return options[0]
      }
    }
    const toStart = resolver(), toEnd = resolver()
    const starts = readings.map(r => toStart(r.start)), ends = readings.map(r => r.end ? toEnd(r.end) : null)
    if (starts.some(value => value === null) || endColumn !== null && ends.some(value => value === null)) {
      return failed('Filen har en klocktid som inte finns i Sverige, eftersom klockan ställdes fram. Fråga nätägaren vilken tid filen använder.')
    }
    if (endColumn === null) {
      const unique = [...new Set(starts as number[])].sort((a, b) => a - b)
      const step = Math.min(...unique.slice(1).map((value, i) => value - unique[i]))
      if (step !== 900_000 && step !== HOUR) return failed('Det går inte att avgöra hur långt varje värde gäller.')
      const firstMidnight = (readings[0].start.minutes ?? 0) % 1440 === 0, lastMidnight = (readings.at(-1)!.start.minutes ?? 0) % 1440 === 0
      if (firstMidnight === lastMidnight) return failed('Filen säger inte om tiden är början eller slutet på varje värde.')
      readings.forEach((r, i) => intervals.push(firstMidnight ? { start: starts[i]!, end: starts[i]! + step, value: r.value } : { start: starts[i]! - step, end: starts[i]!, value: r.value }))
    } else readings.forEach((r, i) => intervals.push({ start: starts[i]!, end: ends[i]!, value: r.value }))
    if (fixedOffset === null && readings.every(r => r.start.offset === null)) {
      // Finns den dubbla timmen bara en gång vet vi inte vilken av dem värdet gäller.
      const double = (time: number) => swedishInstants(...wallOf(time)).length === 2
      const present = new Set(intervals.map(i => endColumn === null && (readings[0].start.minutes ?? 0) % 1440 !== 0 ? i.end : i.start))
      for (let i = intervals.length - 1; i >= 0; i -= 1) {
        const mark = endColumn === null && (readings[0].start.minutes ?? 0) % 1440 !== 0 ? intervals[i].end : intervals[i].start
        if (double(mark) && !swedishInstants(...wallOf(mark)).every(option => present.has(option))) { intervals.splice(i, 1); unclearHour = true }
      }
    }
  }
  if (unclearHour) warn('Timmen när klockan ställs om finns bara en gång i filen. Den har inte lästs, eftersom det inte går att se vilken av de två timmarna den gäller.')

  const from = Date.parse(input.periodStart), to = Date.parse(input.periodEnd)
  const kept: Interval[] = []
  let outside = 0
  for (const interval of intervals.sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (interval.end <= interval.start) return failed('En rad i filen slutar före den börjar.')
    if (interval.end <= from || interval.start >= to) { outside += 1; continue }
    if (interval.start < from || interval.end > to) return failed('Ett värde i filen går över gränsen för perioden vi bad om.')
    if (interval.end - interval.start > MAX_STEP[input.resolution]) return failed('Värdena i filen är grövre än vad vi bad om.')
    const before = kept.at(-1)
    if (before && before.start === interval.start && before.end === interval.end) {
      if (Number(before.value) !== Number(interval.value)) return failed('Samma tid finns två gånger i filen med olika värden.')
      warn('Samma värde finns två gånger i filen. Det har lästs en gång.'); continue
    }
    if (before && interval.start < before.end) return failed('Värden i filen överlappar varandra.')
    kept.push(interval)
  }
  if (outside) warn('Filen innehåller värden utanför perioden. De har inte lästs.')
  if (!kept.length) return failed('Filen innehåller inga värden för perioden.')
  const gaps: Span[] = []
  let cursor = from
  for (const interval of kept) { if (interval.start > cursor) gaps.push([new Date(cursor).toISOString(), new Date(interval.start).toISOString()]); cursor = interval.end }
  if (cursor < to) gaps.push([new Date(cursor).toISOString(), new Date(to).toISOString()])
  for (const gap of gaps.slice(0, 10)) warn(`Värden saknas ${spanText(gap)}.`)
  if (gaps.length > 10) warn(`Värden saknas även i ${gaps.length - 10} luckor till.`)
  // Ovanliga värden namnges med tid, även när de ligger långt ner i filen.
  const positive = kept.map(i => Number(i.value)).filter(value => value > 0).sort((a, b) => a - b), median = positive[Math.floor(positive.length / 2)] ?? 0
  const odd = kept.length >= 10 && median > 0 ? kept.filter(i => Number(i.value) > 50 * median) : []
  for (const interval of odd.slice(0, 5)) warn(`Ovanligt högt värde ${spanText([new Date(interval.start).toISOString(), new Date(interval.end).toISOString()])}: ${interval.value.replace('.', ',')} kWh.`)
  if (odd.length > 5) warn(`${odd.length - 5} värden till är ovanligt höga.`)
  const perDay = positive.reduce((sum, value) => sum + value, 0) / (kept.reduce((sum, i) => sum + i.end - i.start, 0) / DAY)
  const shown = (value: number) => value.toLocaleString('sv-SE', { maximumFractionDigits: 1 })
  if (input.level === null) warn('Det finns inga tidigare värden eller någon årsförbrukning att jämföra med. Kontrollera att nivån är rimlig.')
  else if (input.level && (perDay > 5 * input.level.perDay || perDay < input.level.perDay / 10)) {
    warn(`Värdena är ${shown(perDay)} kWh per dygn i snitt. ${input.level.from === 'values' ? 'Tidigare värden' : 'Årsförbrukningen'} motsvarar ${shown(input.level.perDay)} kWh per dygn. Kontrollera att nivån är rimlig.`)
  }
  return { rows: kept.map(i => ({ start: new Date(i.start).toISOString(), end: new Date(i.end).toISOString(), kwh: i.value })), issues }
}

function wallOf(time: number): [string, number] {
  const text = stockholmDateTimeInputValue(new Date(time))
  return [text.slice(0, 10), Number(text.slice(11, 13)) * 60 + Number(text.slice(14, 16))]
}
