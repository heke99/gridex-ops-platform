// r443: C01, C05
// R44.3 rad 97 och 101: sidan för hävningsunderlag visar registreringen av avbrottsprövning
// bara för användare med contracts.write och customers.read, och valen kommer endast från
// det valda bolagets egna leveransperioder.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ permissions: [] as string[], filters: [] as [string, string, unknown][], waiting: vi.fn() }))
const rows: Record<string, unknown[]> = {
  customer_supply_periods: [{ id: 'p1', customer_id: 'c1', contract_id: null, customer_contract_id: 'k1', metering_point_id: 'm1', source_message_id: 's1', start_date: '2026-01-01' }],
  ediel_rule_packs: [{ id: 'r1' }],
  metering_points: [{ id: 'm1', ediel_metering_point_id: '735123456789012345' }],
  customer_contract_events: [{ customer_contract_id: 'k1', metadata: { termination_kind: 'rescission', supplyEndOn: '2027-01-20' } }],
  ediel_messages: [{ id: 's1', environment: 'test' }],
}
function query(table: string) {
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'in', 'is', 'order', 'limit']) chain[method] = (column: string, value: unknown) => {
    if (method === 'eq' || method === 'in') io.filters.push([table, column, value])
    return chain
  }
  chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows[table], error: null })
  return chain
}
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: async () => ({ companyId: 'company-a', userId: 'user-a', permissions: io.permissions }) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ from: query }) }))

vi.mock('@/lib/ediel/production/supplyRescissionOperation', () => ({ listWaitingSupplyRescissions: io.waiting }))

import Page from '@/app/admin/ediel/supply-rescission-sources/page'

const render = async () => renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
const read = ['communication.read', 'contracts.read', 'metering.read']

describe('avbrottsprövningens formulär på sidan för hävningsunderlag', () => {
  beforeEach(() => { io.filters = []; io.waiting.mockReset().mockResolvedValue([]) })

  it('visas för behörig användare med bolagets egna kund, avtal och anläggning', async () => {
    io.permissions = [...read, 'contracts.write', 'customers.read']
    const html = await render()
    expect(html).toContain('Prövning före avbrott eller uppsägning')
    expect(html).toContain('value="c1:k1:m1"')
    for (const label of ['Registrera prövning', 'Registrera betalningsuppmaning', 'Registrera delgivning', 'Orsak till avbrottet', 'Sista dag för rättelse'])
      expect(html).toContain(label)
    for (const table of ['customer_supply_periods', 'metering_points', 'ediel_messages'])
      expect(io.filters).toContainEqual([table, 'company_id', 'company-a'])
  }, 30_000)

  // r4456: J03, SV.07
  it('föreslår dygnet efter sista leveransdagen i den registrerade hävningen', async () => {
    io.permissions = [...read, 'contracts.write', 'customers.read']
    const html = await render()
    expect(html).toContain('type="hidden" name="actionOn" value="2027-01-21"')
    expect(html).toContain('Prövningen gäller åtgärdsdagen 2027-01-21, dygnet efter sista leveransdagen')
    expect(io.filters).toContainEqual(['customer_contract_events', 'company_id', 'company-a'])
  }, 30_000)

  it('listar underlag som väntar med länk, och säger till när listan inte kan läsas', async () => {
    io.permissions = read
    io.waiting.mockResolvedValue([{ artifactId: 'artifact-a', reference: 'Hävningsbeslut 1', point: '735123456789012345', effectiveAt: '2027-01-20T23:00:00Z', archivedAt: '2027-01-05T09:00:00Z', own: true, status: 'archived' }])
    const html = await render()
    expect(io.waiting).toHaveBeenCalledExactlyOnceWith({ companyId: 'company-a', actorUserId: 'user-a' })
    expect(html).toContain('href="?artifactId=artifact-a"'); expect(html).toContain('en annan person måste granska')
    io.waiting.mockResolvedValue([])
    expect(await render()).toContain('Inga underlag väntar')
    io.waiting.mockRejectedValue(Error('nere'))
    expect(await render()).toContain('kunde inte läsas')
  }, 30_000)

  it('visas inte utan rätt att ändra avtal', async () => {
    io.permissions = [...read, 'customers.read']
    expect(await render()).not.toContain('Prövning före avbrott eller uppsägning')
  }, 30_000)
})
