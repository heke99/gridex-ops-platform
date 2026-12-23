// Rättningsplanen: V2-Z13-21D (rättningsplanen steg 11)
// ediel-rule: Z13-UPPREPNING-FRIST
// r4456: NY.45
// En Z13 som elanvändaren inte godkänt får begäras på nytt först efter 21 dagar (TE-09).
import { describe, expect, it, vi } from 'vitest'

const rows = vi.hoisted(() => ({
  permissions: [] as Record<string, unknown>[],
  messages: [] as Record<string, unknown>[],
  links: [] as Record<string, unknown>[],
  assignments: [] as Record<string, unknown>[],
  sites: [] as Record<string, unknown>[],
  filters: [] as string[],
}))
vi.mock('@/lib/supabase/service', () => {
  const query = (table: string) => {
    const filters: [string, string, unknown][] = []
    const chain = {
      select: () => chain,
      eq: (c: string, v: unknown) => { filters.push(['eq', c, v]); rows.filters.push(`${table}.${c}`); return chain },
      neq: (c: string, v: unknown) => { filters.push(['neq', c, v]); return chain },
      in: (c: string, v: unknown[]) => { filters.push(['in', c, v]); return chain },
      not: () => chain,
      then: (resolve: (value: { data: unknown; error: null }) => unknown) => {
        const source = { metering_permissions: rows.permissions, ediel_messages: rows.messages, ediel_assignment_permission_links: rows.links, ediel_service_assignments: rows.assignments, metering_permission_sites: rows.sites }[table]!
        const data = source.filter(row => filters.every(([op, c, v]) => op === 'eq' ? row[c] === v : op === 'neq' ? row[c] !== v : (v as unknown[]).includes(row[c])))
        return Promise.resolve({ data, error: null }).then(resolve)
      },
    }
    return chain
  }
  return { supabaseService: { from: query } }
})

import { z13RepeatEarliestDate } from '@/lib/ediel/services/z13Repeat'
import { unapprovedZ13RepeatEarliestDate } from '@/lib/ediel/flows/prodatServicePermission'

describe('Spärr mot ny Z13 inom 21 dagar (V2-Z13-21D)', () => {
  // Elmarknadshandboken s. 202–203 "först efter tidsfristen på 21 dagar"; Svk18 och GF-04:
  // dag 21 spärrad (fristens slutdag), dag 22 tillåten. Ingen helgflytt (källorna går isär).
  it('spärrar till och med dag 21 och släpper dag 22 efter sändningen', () => {
    const sent = ['2026-12-01T10:00:00+01:00']
    expect(z13RepeatEarliestDate(sent, new Date('2026-12-22T23:59:00+01:00'))).toBe('2026-12-23')
    expect(z13RepeatEarliestDate(sent, new Date('2026-12-23T00:00:00+01:00'))).toBeNull()
    // GF-04: Z13 2027-02-01; dag 21 (2027-02-22) spärrad, dag 22 (2027-02-23) tillåten.
    const gf04 = ['2027-02-01T10:00:00+01:00']
    expect(z13RepeatEarliestDate(gf04, new Date('2027-02-22T12:00:00+01:00'))).toBe('2027-02-23')
    expect(z13RepeatEarliestDate(gf04, new Date('2027-02-23T00:00:00+01:00'))).toBeNull()
    // Begäran 31 mars: spärrad till och med 21 april, tillåten 22 april.
    const march = ['2027-03-31T21:59:59Z']
    expect(z13RepeatEarliestDate(march, new Date('2027-04-21T21:59:00Z'))).toBe('2027-04-22')
    expect(z13RepeatEarliestDate(march, new Date('2027-04-21T22:00:00Z'))).toBeNull()
    // Slutdag lördag 2027-04-10 (Z13 lördag 2027-03-20) flyttas inte: söndag 11 april tillåten.
    expect(z13RepeatEarliestDate(['2027-03-20T10:00:00+01:00'], new Date('2027-04-11T08:00:00+02:00'))).toBeNull()
  }, 30_000)
  it('utan tidigare ej godkänd begäran finns ingen spärr', () => {
    expect(z13RepeatEarliestDate([], new Date('2026-12-21T12:00:00+01:00'))).toBeNull()
  })
  it('läser bara samma bolag, kund och nätföretag och bara ej godkända statusar', async () => {
    rows.permissions = [
      { id: 'p-old', company_id: 'c1', customer_id: 'k1', status: 'rejected_passive_timeout', outbound_z13_message_id: 'm-old' },
      { id: 'p-approved', company_id: 'c1', customer_id: 'k1', status: 'approved', outbound_z13_message_id: 'm-ok' },
      { id: 'p-other', company_id: 'c2', customer_id: 'k1', status: 'z13_sent', outbound_z13_message_id: 'm-other' },
    ]
    const scope = { environment: 'test', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z13', customer_id: 'k1' }
    rows.messages = [
      { ...scope, id: 'm-old', company_id: 'c1', receiver_ediel_id: '22222', message_sent_at: '2026-12-10T09:00:00+01:00' },
      { ...scope, id: 'm-ok', company_id: 'c1', receiver_ediel_id: '22222', message_sent_at: '2026-12-15T09:00:00+01:00' },
      { ...scope, id: 'm-other', company_id: 'c2', receiver_ediel_id: '22222', message_sent_at: '2026-12-15T09:00:00+01:00' },
    ]
    const now = new Date('2026-12-20T12:00:00+01:00')
    await expect(unapprovedZ13RepeatEarliestDate({ environment: 'test', companyId: 'c1', customerId: 'k1', permissionId: 'p-new', assignmentId: 'u-new', mode: 'V', receiverEdielId: '22222' }, now)).resolves.toBe('2027-01-01')
    await expect(unapprovedZ13RepeatEarliestDate({ environment: 'test', companyId: 'c1', customerId: 'k1', permissionId: 'p-new', assignmentId: 'u-new', mode: 'V', receiverEdielId: '33333' }, now)).resolves.toBeNull()
    expect(rows.filters).toContain('metering_permissions.company_id')
    expect(rows.filters).toContain('ediel_messages.company_id')
  })
  it.each(['test', 'production'] as const)('isolerar Z13 i %s från andra miljöer och ovidkommande meddelanden', async environment => {
    const input = { environment, companyId: 'c1', customerId: 'k1', permissionId: 'new', assignmentId: 'u-new', mode: 'V' as const, receiverEdielId: '22222' }
    const now = new Date('2026-12-20T12:00:00+01:00')
    const sent = { id: 'm', company_id: 'c1', customer_id: 'k1', receiver_ediel_id: '22222', environment,
      direction: 'outbound', message_family: 'PRODAT', message_code: 'Z13', message_sent_at: '2026-12-10T09:00:00+01:00' }
    rows.permissions = [{ id: 'prior', company_id: 'c1', customer_id: 'k1', status: 'z13_sent', outbound_z13_message_id: 'm' }]
    for (const change of [{ environment: environment === 'production' ? 'test' : 'production' }, { direction: 'inbound' },
      { message_family: 'UTILTS' }, { message_code: 'Z18' }, { customer_id: 'k2' }, { company_id: 'c2' }, { message_sent_at: null }]) {
      rows.messages = [{ ...sent, ...change }]
      await expect(unapprovedZ13RepeatEarliestDate(input, now)).resolves.toBeNull()
    }
    rows.messages = [sent]
    await expect(unapprovedZ13RepeatEarliestDate(input, now)).resolves.toBe('2027-01-01')
  })

  describe('undertyp och anläggning (NY.45)', () => {
    const now = new Date('2026-12-20T12:00:00+01:00')
    const ask = (own: { mode?: 'V' | 'VH', sites?: string[] } = {}) => {
      rows.assignments = [...rows.assignments.filter(row => row.id !== 'u-new'), { id: 'u-new', company_id: 'c1', object_ids: own.sites ?? ['A'] }]
      return unapprovedZ13RepeatEarliestDate({ environment: 'test', companyId: 'c1', customerId: 'k1', permissionId: 'p-new', assignmentId: 'u-new', mode: own.mode ?? 'V', receiverEdielId: '22222' }, now)
    }
    /** Tidigare begäran som kunden inte har godkänt. */
    function prior(...own: { sent: string, mode?: string | null, sites?: string[], company?: string }[]) {
      rows.permissions = []; rows.messages = []; rows.links = []; rows.assignments = []; rows.sites = []
      own.forEach((o, i) => {
        rows.permissions.push({ id: `p${i}`, company_id: 'c1', customer_id: 'k1', status: 'rejected_passive_timeout', outbound_z13_message_id: `m${i}`, permission_scope: o.mode === undefined ? 'V' : o.mode })
        rows.messages.push({ id: `m${i}`, company_id: 'c1', customer_id: 'k1', receiver_ediel_id: '22222', environment: 'test', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z13', message_sent_at: o.sent })
        if (!o.sites) return
        rows.links.push({ company_id: o.company ?? 'c1', permission_id: `p${i}`, assignment_id: `u${i}` })
        rows.assignments.push({ id: `u${i}`, company_id: o.company ?? 'c1', object_ids: o.sites })
      })
    }
    const sent = '2026-12-10T09:00:00+01:00'
    it('Z13V spärrar inte Z13VH, och tvärtom', async () => {
      prior({ sent, mode: 'V', sites: ['A'] })
      await expect(ask({ mode: 'VH' })).resolves.toBeNull()
      await expect(ask({ mode: 'V' })).resolves.toBe('2027-01-01')
      prior({ sent, mode: 'VH', sites: ['A'] })
      await expect(ask({ mode: 'V' })).resolves.toBeNull()
      await expect(ask({ mode: 'VH' })).resolves.toBe('2027-01-01')
    })
    it('okänd undertyp spärrar båda', async () => {
      prior({ sent, mode: null, sites: ['A'] })
      await expect(ask({ mode: 'V' })).resolves.toBe('2027-01-01')
      await expect(ask({ mode: 'VH' })).resolves.toBe('2027-01-01')
    })
    it('en anläggning som inte ingick får begäras direkt', async () => {
      prior({ sent, sites: ['A'] })
      await expect(ask({ sites: ['A', 'B'] })).resolves.toBeNull()
      await expect(ask({ sites: ['B'] })).resolves.toBeNull()
      await expect(ask({ sites: ['A'] })).resolves.toBe('2027-01-01')
    })
    it('två begäran som tillsammans täcker anläggningarna spärrar tills den första är fri', async () => {
      prior({ sent, sites: ['A'] }, { sent: '2026-12-15T09:00:00+01:00', sites: ['B'] })
      await expect(ask({ sites: ['A', 'B'] })).resolves.toBe('2027-01-01')
      await expect(ask({ sites: ['B'] })).resolves.toBe('2027-01-06')
      await expect(ask({ sites: ['A', 'B', 'C'] })).resolves.toBeNull()
    })
    it.each([['partially_approved', 'approved'], ['ended', 'ended']])('delvis godkänd begäran (%s) spärrar de anläggningar som inte godkändes', async (status, site) => {
      prior({ sent, sites: ['A', 'B'] })
      rows.permissions[0].status = status
      rows.sites = [{ company_id: 'c1', metering_permission_id: 'p0', facility_id: 'A', status: site }, { company_id: 'c2', metering_permission_id: 'p0', facility_id: 'B', status: 'approved' }]
      await expect(ask({ sites: ['B'] })).resolves.toBe('2027-01-01')
      // A är godkänd och prövas mot tillståndet i databasen, inte mot 21 dagar.
      await expect(ask({ sites: ['A'] })).resolves.toBeNull()
      expect(rows.filters).toContain('metering_permission_sites.company_id')
    })
    it('okänd omfattning spärrar alla anläggningar', async () => {
      prior({ sent }, { sent, sites: ['A'] })
      await expect(ask({ sites: ['B'] })).resolves.toBe('2027-01-01')
      // En koppling i ett annat bolag säger inget om omfattningen.
      prior({ sent, sites: ['A'], company: 'c2' })
      await expect(ask({ sites: ['B'] })).resolves.toBe('2027-01-01')
      expect(rows.filters).toContain('ediel_assignment_permission_links.company_id')
      expect(rows.filters).toContain('ediel_service_assignments.company_id')
    })
  })
})
