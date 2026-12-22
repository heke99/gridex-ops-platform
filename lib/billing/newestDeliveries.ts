import { supabaseService } from '@/lib/supabase/service'
import { instantMicros } from './underlayIntervals'

type Reading = Record<string, unknown>
type Interval = { row: Reading; id: string; start: bigint; end: bigint }
type ReadVersions = (ids: string[]) => Promise<Map<string, string | null>>

/** Versionstiden för den nyaste leveransen av varje värde; null när den inte är känd. */
export async function readValueVersions(companyId: string, ids: string[]): Promise<Map<string, string | null>> {
  const versions = new Map<string, string | null>(ids.map((id) => [id, null]))
  // Typen följer den samordnade schemafångsten.
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_read_metering_value_versions_v1',
    args: { p_company_id: string; p_value_ids: string[] }) => PromiseLike<{ data: unknown; error: unknown }>
  for (let offset = 0; offset < ids.length; offset += 1000) {
    const { data, error } = await rpc('gridex_read_metering_value_versions_v1', { p_company_id: companyId, p_value_ids: ids.slice(offset, offset + 1000) })
    if (error) throw error
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('metering_value_versions_invalid')
    for (const [id, at] of Object.entries(data)) if (versions.has(id) && typeof at === 'string') versions.set(id, at)
  }
  return versions
}

const covers = (union: Array<[bigint, bigint]>, start: bigint, end: bigint) => union.some(([from, until]) => from <= start && until >= end)

function add(union: Array<[bigint, bigint]>, added: Array<[bigint, bigint]>): Array<[bigint, bigint]> {
  const merged: Array<[bigint, bigint]> = []
  for (const [start, end] of [...union, ...added].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const last = merged.at(-1)
    if (last && start <= last[1]) { if (end > last[1]) last[1] = end } else merged.push([start, end])
  }
  return merged
}

/**
 * Nätägaren kan ersätta en period med en annan upplösning, till exempel ett månadsvärde med
 * dygnsvärden. Båda är då gällande i mätvärdeslagret, för de har olika nycklar. Ett värde räknas
 * bort här bara när strikt nyare leveranser för samma mätpunkt, register, produkt och riktning
 * täcker hela dess period. Går ordningen inte att styrka lämnas överlappet, och perioden hålls.
 */
export async function newestDeliveries<T extends Reading>(rows: T[], readVersions: ReadVersions): Promise<T[]> {
  const groups = new Map<string, Interval[]>()
  for (const row of rows) {
    const start = instantMicros(String(row.period_start)), end = instantMicros(String(row.period_end))
    if (start === null || end === null || end <= start || typeof row.id !== 'string') continue
    const direction = String(row.direction ?? '').includes('production') ? 'production' : 'consumption'
    const key = JSON.stringify([row.metering_point_id ?? null, direction, row.register_code ?? null, row.product_code ?? null])
    const group = groups.get(key)
    const interval = { row, id: row.id, start, end }
    if (group) group.push(interval)
    else groups.set(key, [interval])
  }
  const replaced = new Set<string>()
  for (const group of groups.values()) {
    group.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0))
    let until = group[0].end
    let overlaps = false
    for (const { start, end } of group.slice(1)) {
      if (start < until) { overlaps = true; break }
      until = end
    }
    if (!overlaps) continue
    const versions = await readVersions(group.map(({ id }) => id))
    const timed = group.map((interval) => ({ ...interval, version: instantMicros(versions.get(interval.id) ?? '') }))
    if (timed.some(({ version }) => version === null)) continue
    const newestFirst = [...new Set(timed.map(({ version }) => version!))].sort((a, b) => (a > b ? -1 : 1))
    let union: Array<[bigint, bigint]> = []
    for (const version of newestFirst) {
      const delivery = timed.filter((interval) => interval.version === version)
      for (const { id, start, end } of delivery) if (covers(union, start, end)) replaced.add(id)
      union = add(union, delivery.map(({ start, end }) => [start, end]))
    }
  }
  return replaced.size ? rows.filter((row) => !replaced.has(String(row.id))) : rows
}
