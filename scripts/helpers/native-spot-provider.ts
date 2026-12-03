// Synthetic elprisetjustnu responses for the owned native stack (injected fetchImpl, never external traffic).
// One deterministic price function for every native billing suite: spot months are platform-wide rows,
// so all suites must import identical prices whichever runs first.
const STOCKHOLM = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
export function stockholmOffsetMinutes(ms: number) {
  const parts = STOCKHOLM.formatToParts(new Date(ms))
  const get = (type: string) => Number(parts.find(part => part.type === type)!.value)
  return Math.round((Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute')) - ms) / 60000)
}
function localIso(ms: number) {
  const offset = stockholmOffsetMinutes(ms)
  return `${new Date(ms + offset * 60000).toISOString().slice(0, 19)}+${String(offset / 60).padStart(2, '0')}:00`
}
export function stockholmMidnightUtc(date: string) {
  return Date.parse(`${date}T00:00:00Z`) - stockholmOffsetMinutes(Date.parse(`${date}T12:00:00Z`) - 12 * 3600_000) * 60000
}
/** SEK/kWh for the quarter starting at `utc` (ISO). Defaults 0.5; named hours carry scenario prices. */
export const SYNTHETIC_SPOT_OVERRIDES: Record<string, number> = {
  // TERM02.07: the two local 02:00 hours of 2026-10-25 (CEST, then CET).
  '2026-10-25T00': 0.75, '2026-10-25T01': 1.2,
  // TERM02.01: non-uniform consumption, 2026-11-02 local 00-01 h (CET).
  '2026-11-01T23': 0.4, '2026-11-02T00': 1,
  // TERM02.02: negative, zero and positive price, 2026-11-03 local 00-02 h.
  '2026-11-02T23': -0.5, '2026-11-03T00': 0, '2026-11-03T01': 1.2,
}
export function syntheticSpotPrice(utc: string) { return SYNTHETIC_SPOT_OVERRIDES[utc.slice(0, 13)] ?? 0.5 }
export function syntheticSpotDay(date: string) {
  const next = new Date(Date.parse(`${date}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10)
  const rows = []
  for (let t = stockholmMidnightUtc(date); t < stockholmMidnightUtc(next); t += 900_000) {
    rows.push({ SEK_per_kWh: syntheticSpotPrice(new Date(t).toISOString()), EUR_per_kWh: 0.045, EXR: 11.1, time_start: localIso(t), time_end: localIso(t + 900_000) })
  }
  return rows
}
export const syntheticSpotProvider = (async (url: string) => {
  const match = /prices\/(\d{4})\/(\d{2})-(\d{2})_SE3\.json/.exec(String(url))
  if (!match) return new Response('[]', { status: 404 })
  return new Response(JSON.stringify(syntheticSpotDay(`${match[1]}-${match[2]}-${match[3]}`)), { status: 200, headers: { 'content-type': 'application/json' } })
}) as unknown as typeof fetch
