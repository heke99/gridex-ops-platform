// r443: en öppen rättelse stoppar bara sin egen rad när bolagets underlag massköas till partnern
// Verkligt: massköningen och bedömningen. Utbytt gräns: databasen, som svarar med spärrens verkliga kod.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ refuse: {} as Record<string, { code: string; message: string }>, inserted: [] as string[], readiness: {} as Record<string, string> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customers/protectedIdentity', async (original) => ({ ...await original<object>(), protectedCustomerIds: async () => new Set() }))
vi.mock('@/lib/ediel/production/customerLifeEventExport', async (original) => ({ ...await original<object>(), readCustomerLifeEventExportProjection: async () => null }))
vi.mock('@/lib/supabase/service', () => {
  const answer = (table: string) => {
    let row: Record<string, unknown> | null = null, id = '', update: Record<string, unknown> | null = null
    const run = () => {
      if (update) { io.readiness[id] = String(update.readiness_status); return { data: null, error: null } }
      if (!row) return { data: table === 'customers' ? { id: 'kund', company_id: 'bolag' } : table === 'companies' ? { id: 'bolag', status: 'active', is_active: true, is_paused: false } : null, error: null }
      const underlay = String(row.billing_underlay_id)
      if (io.refuse[underlay]) return { data: null, error: io.refuse[underlay] }
      io.inserted.push(underlay)
      return { data: { id: `export-${underlay}`, ...row }, error: null }
    }
    const builder: Record<string, unknown> = {
      insert: (value: Record<string, unknown>) => { row = value; return builder },
      update: (value: Record<string, unknown>) => { update = value; return builder },
      eq: (column: string, value: string) => { if (column === 'id') id = value; return builder },
      single: async () => run(), maybeSingle: async () => run(),
      then: (resolve: (value: unknown) => unknown) => resolve(update ? run() : { data: [], error: null }),
    }
    for (const name of ['select', 'in', 'is', 'or', 'order', 'limit', 'neq', 'not']) builder[name] = () => builder
    return builder
  }
  return { supabaseService: { from: answer, rpc: async () => ({ data: null, error: null }) } }
})

import { queueReadyBillingUnderlayExports } from '@/lib/cis/db-data'

const underlay = (id: string) => ({ id, company_id: 'bolag', customer_id: 'kund', site_id: null, metering_point_id: null, underlay_year: 2026, underlay_month: 11, status: 'validated', total_kwh: 10, total_sek_ex_vat: 5, source_system: 'manual' })
const run = () => queueReadyBillingUnderlayExports({ actorUserId: 'person', underlays: ['a', 'b', 'c'].map(underlay) as never, meterValues: [], partnerExports: [], batchKey: 'x' })
beforeEach(() => { io.refuse = {}; io.inserted = []; io.readiness = {} })

it.each(['billing_source_correction_required', 'billing_underlay_correction_review_required'])('%s: de andra raderna köas och raden visas som stoppad', async (message) => {
  io.refuse.b = { code: '23514', message }
  const result = await run()
  expect(io.inserted).toEqual(['a', 'c'])
  expect(result).toMatchObject({ createdCount: 2, blockedCount: 1 })
  expect(result.readinessByUnderlayId.get('b')).toMatchObject({ status: 'blocked', isExportable: false, issues: expect.arrayContaining([expect.objectContaining({ code: 'underlay_correction_open' })]) })
  expect(io.readiness.b).toBe('blocked')
})

it('ett annat fel döljs inte', async () => {
  io.refuse.b = { code: '23514', message: 'export_item_customer_required' }
  await expect(run()).rejects.toMatchObject({ message: 'export_item_customer_required' })
})
