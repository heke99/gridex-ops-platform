import { beforeEach, expect, it, vi } from 'vitest'
import { listEdielMessageEvents } from '@/lib/ediel/db'

const from = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from } }))
vi.mock('@/lib/supabase/tenantDb', () => ({}))
vi.mock('@/lib/ediel/inbound/businessAckReadModel', () => ({}))
vi.mock('@/lib/ediel/prodat/prodatDocumentFields', () => ({}))
vi.mock('@/lib/ediel/prodat/prodatReferenceFields', () => ({}))
vi.mock('@/lib/ediel/core/edifactTokenizer', () => ({}))
vi.mock('@/lib/ediel/core/productionGuards', () => ({}))
vi.mock('@/lib/ediel/rulebook/testCaseMatcher', () => ({}))
vi.mock('@/lib/ediel/rulebook/messageParser', () => ({}))
vi.mock('@/lib/ediel/rulebook/validator', () => ({}))

const current = { id: 'm1', company_id: 'A' }
const first = { id: 'e1', company_id: 'A', ediel_message_id: 'm1', created_at: '2027-01-01T10:00:00Z' }
const latest = { ...first, id: 'e2', created_at: '2027-01-01T11:00:00Z' }
const events = [
  first, latest, { ...first, id: 'foreign', company_id: 'B' },
  { ...first, id: 'unowned', company_id: null }, { ...first, id: 'other', ediel_message_id: 'm2' },
]
type Row = Record<string, unknown>
function configure(parent: Row | null, ignoreEventFilters = false) {
  const used: Record<string, Record<string, string>> = {}
  from.mockImplementation((table: string) => {
    if (!['ediel_messages', 'ediel_message_events'].includes(table)) throw Error('unexpected relation')
    const filters: Record<string, string> = {}
    used[table] = filters
    const matches = (row: Row) => Object.entries(filters).every(([key, value]) => row[key] === value)
    return {
      select() { return this },
      eq(key: string, value: string) { filters[key] = value; return this },
      // Return the declared parent even on mismatch to test post-read validation.
      async maybeSingle() { return { data: parent, error: null } },
      async order(column: string, options: { ascending: boolean }) {
        expect([column, options.ascending]).toEqual(['created_at', false])
        const rows = events.filter(row => ignoreEventFilters || matches(row))
        return { data: rows.sort((a, b) => b.created_at.localeCompare(a.created_at)), error: null }
      },
    }
  })
  return used
}
beforeEach(() => { from.mockReset() })

it.each(['A', null])('limits message history to its parent for requested company %s', async company => {
  const used = configure(current)
  expect(await listEdielMessageEvents('m1', company)).toEqual([latest, first])
  expect(used.ediel_messages).toEqual(company ? { id: 'm1', company_id: company } : { id: 'm1' })
  expect(used.ediel_message_events).toEqual({ ediel_message_id: 'm1', company_id: 'A' })
})

it.each(['A', null])('discards foreign, unowned and unrelated rows returned despite filters for %s', async company => {
  configure(current, true)
  expect(await listEdielMessageEvents('m1', company)).toEqual([latest, first])
})

it.each([
  { company: 'A', parent: null },
  { company: 'A', parent: { ...current, company_id: 'B' } },
  { company: 'A', parent: { ...current, id: 'm2' } },
  { company: null, parent: null },
  { company: null, parent: { ...current, company_id: null } },
  { company: null, parent: { ...current, company_id: ' ' } },
  { company: null, parent: { ...current, id: 'm2' } },
])('skips the event query for inconsistent or missing parent %#', async ({ company, parent }) => {
  configure(parent)
  expect(await listEdielMessageEvents('m1', company)).toEqual([])
  expect(from).toHaveBeenCalledExactlyOnceWith('ediel_messages')
})

it.each(['', '  '])('never promotes blank tenant input %j to platform scope', async company => {
  configure(current)
  await expect(listEdielMessageEvents('m1', company)).rejects.toThrow('company_id_required')
  expect(from).not.toHaveBeenCalled()
})
