/* eslint-disable @typescript-eslint/no-explicit-any -- begränsad databasport för läsning i sidor */
// OPS-102, OPS-103, OPS-135, OPS-152, OPS-167: svep och importer ska nå sista raden även när
// servern kapar en sida, och en import får inte bli klar eller fastna av en tom eller osparad sida.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  tables: {} as Record<string, any[]>, cap: 1000, failUpdate: false, stagedSizes: [] as number[], rpc: [] as string[],
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/runtime/dependencyCircuit', () => ({ withDependencyCircuit: (_name: string, fn: () => unknown) => fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name: string, args: any) => {
    db.rpc.push(name)
    if (name === 'gridex_stage_energy_geodata_features_v2') {
      db.stagedSizes.push(args.p_features.length)
      // Samma regel som databasen: en tom lista avvisas.
      if (args.p_features.length === 0) return { data: null, error: { code: '22023', message: 'empty features' } }
      return { data: [{ rows_upserted: args.p_features.length }], error: null }
    }
    return { data: null, error: null }
  },
  from(table: string) {
    const tests: Array<(row: any) => boolean> = []
    let limit = Infinity, offset = 0, ordered: string | null = null, single = false, patch: any = null
    const q: any = {
      select: () => q, or: () => q,
      update: (value: any) => { patch = value; return q },
      eq: (key: string, value: unknown) => { tests.push(row => row[key] === value); return q },
      is: (key: string, value: unknown) => { tests.push(row => (row[key] ?? null) === value); return q },
      in: (key: string, values: unknown[]) => { tests.push(row => values.includes(row[key])); return q },
      gt: (key: string, value: string) => { tests.push(row => row[key] > value); return q },
      order: (key: string) => { ordered = key; return q },
      range: (from: number, to: number) => { offset = from; limit = to - from + 1; return q },
      limit: (value: number) => { limit = value; return q },
      maybeSingle: () => { single = true; return q },
      then(resolve: any, reject: any) {
        if (patch && db.failUpdate && table === 'platform_data_import_runs') return Promise.resolve({ data: null, error: { message: 'tappad anslutning' } }).then(resolve, reject)
        let rows = (db.tables[table] ?? []).filter(row => tests.every(test => test(row)))
        if (patch) rows.forEach(row => Object.assign(row, patch))
        if (ordered) rows = [...rows].sort((a, b) => a[ordered as string] < b[ordered as string] ? -1 : 1)
        rows = rows.slice(offset, offset + Math.min(limit, db.cap))
        return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null }).then(resolve, reject)
      },
    }
    return q
  },
} }))

import { createSupabaseGridOwnerPort } from '@/lib/actor-registry/gridOwnerSupabasePort'
import { refreshProductionRouteProfileReadiness } from '@/lib/ediel/routeProfileProductionReadiness'
import { defaultSModeEndWatchDeps } from '@/lib/ediel/energySharing/sModeEndWatch'
import { listActiveCompanies } from '@/lib/tenant/activeCompanies'
import { runSvkGeometryImport } from '@/lib/energy/svkGeometryImport'

const id = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
const range = (count: number) => Array.from({ length: count }, (_, index) => index + 1)

beforeEach(() => {
  Object.assign(db, { tables: {}, cap: 1000, failUpdate: false, stagedSizes: [], rpc: [] })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('läsning till sista raden', () => {
  it.each([[1000, 1000], [1000, 999], [1001, 500], [1001, 1000]])('nätägarregistret: %i rader med tak %i', async (count, cap) => {
    db.cap = cap
    db.tables.grid_owners = range(count).map(index => ({ id: id(index) }))
    const rows = await createSupabaseGridOwnerPort('person').listGridOwners()
    expect(rows).toHaveLength(count)
    expect(new Set(rows.map(row => row.id)).size).toBe(count)
  })

  it.each([352, 1000, 1001])('nattkontrollen prövar var och en av %i profiler', async count => {
    db.tables.ediel_route_profiles = range(count).map(index => ({ id: id(index), environment: 'production' }))
    // Provet gäller urvalet. Utan övriga uppgifter blir varje profil spärrad eller felmärkt, men räknad.
    const result = await refreshProductionRouteProfileReadiness({ limit: 1000 })
    expect(result.checked + result.errors.length).toBe(count)
  })

  it.each([1, 300, 301, 1001])('S-bevakningen når det enda beviset hos bolag %i', async position => {
    const active = { status: 'active', lifecycle_status: 'active', is_active: true, archived_at: null }
    db.tables.companies = [...range(1001).map(index => ({ id: id(index), name: `Bolag ${String(index).padStart(4, '0')}`, ...active })),
      { id: id(5000), name: 'Avslutat', ...active, status: 'closed' }]
    const proof = { edition: 'P27', revoked_at: null, environment: 'production' }
    db.tables.ediel_energy_sharing_s_activations = [
      { id: id(1), company_id: id(position), ...proof },
      { id: id(2), company_id: id(5000), ...proof },
      { id: id(3), company_id: id(2), ...proof, revoked_at: '2027-04-01' },
      { id: id(4), company_id: id(2), ...proof, edition: 'P26' },
    ]
    expect(await (await defaultSModeEndWatchDeps()).listTargets(['production'])).toEqual([{ companyId: id(position), environment: 'production' }])
  })
})

it('bolagslistan läser alla utan gräns och följer en angiven gräns', async () => {
  db.tables.companies = range(1001).map(index => ({ id: id(index), name: `Bolag ${String(index).padStart(4, '0')}`, status: 'active', lifecycle_status: 'active', is_active: true, archived_at: null }))
  expect(await listActiveCompanies()).toHaveLength(1001)
  expect(await listActiveCompanies(100)).toHaveLength(100)
})

describe('import av nätområden i sidor', () => {
  const source = (total: number, extra: Record<string, unknown> = {}) => vi.stubGlobal('fetch', async (url: string) => {
    const query = new URL(url).searchParams
    const from = Number(query.get('resultOffset')), size = Number(query.get('resultRecordCount'))
    const features = range(total).slice(from, from + size).map(index => ({ id: index, properties: { OBJECTID: index, Natomrade: `N${index}`, Namn: 'Prov', Agare: 'Provnät', Elomrade: 'SE3' }, geometry: { type: 'Point', coordinates: [1, 1] } }))
    return new Response(JSON.stringify({ features, ...extra }), { headers: { 'content-type': 'application/json' } })
  })
  beforeEach(() => {
    db.tables.energy_geodata_versions = [{ id: 'version', version_key: 'v1', status: 'importing' }]
    db.tables.platform_data_import_runs = [{ id: 'run', status: 'running', metadata: { geodata_version: 'v1', next_offset: 0 } }]
  })
  async function importAll() {
    let offset: number | null = 0, pages = 0
    while (offset !== null && pages < 10) { pages += 1; offset = (await runSvkGeometryImport({ runId: 'run', offset })).nextOffset }
    return pages
  }

  it.each([[249, 1], [250, 2], [251, 2], [499, 2], [500, 3], [501, 3]])('%i områden blir klara', async (total, pages) => {
    source(total)
    expect(await importAll()).toBe(pages)
    expect(db.stagedSizes.reduce((sum, size) => sum + size, 0)).toBe(total)
    expect(db.stagedSizes).not.toContain(0)
    expect(db.tables.platform_data_import_runs[0]).toMatchObject({ status: 'completed', records_seen: total })
    expect(db.rpc).toContain('gridex_promote_energy_geodata_version')
  })

  it('en helt tom källa och en tom sida som säger att mer finns stoppas', async () => {
    source(0)
    await expect(runSvkGeometryImport({ runId: 'run', offset: 0 })).rejects.toMatchObject({ code: '22023' })
    source(250, { exceededTransferLimit: true })
    await expect(runSvkGeometryImport({ runId: 'run', offset: 250 })).rejects.toThrow('tom sida')
    expect(db.rpc).not.toContain('gridex_promote_energy_geodata_version')
  })

  it('en osparad position är inget lyckat varv och läses om från samma sida', async () => {
    source(300)
    db.failUpdate = true
    expect(await runSvkGeometryImport({ runId: 'run', offset: 0 })).toMatchObject({ ok: false, nextOffset: 0, errors: ['svk_import_position_not_saved'] })
    expect(db.tables.platform_data_import_runs[0]).toMatchObject({ status: 'running', metadata: { next_offset: 0 } })
    expect(db.tables.energy_geodata_versions[0].status).toBe('importing')
    db.failUpdate = false
    expect(await runSvkGeometryImport({ runId: 'run', offset: 0 })).toMatchObject({ ok: true, nextOffset: 250 })
  })
})
