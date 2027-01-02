import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BeforeAttestation, beforeAttestationRows, type BeforeAttestationInput } from '@/components/admin/go-live/BeforeAttestation'
import { GridOwnerRoutes } from '@/components/admin/go-live/GridOwnerRoutes'

const owners = Array.from({ length: 170 }, (_, index) => ({
  edielId: String(42000 + index), name: null, agreements: false, metering: false,
}))

type Role = 'supplier' | 'esco'
function fixture(id: string, roles: Role[]): BeforeAttestationInput {
  return {
    companyId: id,
    company: { id, org_number: '0000000000', primary_contact_email: 'kontakt@example.test', esett_status: 'ready' },
    view: { companyId: id, items: roles.flatMap(actorRole =>
      (['PRODAT', 'UTILTS'] as const).map(messageFamily => ({
        actorRole, messageFamily, identity: { legalEdielId: '12345', transportAgentEdielId: '22222',
          unbId: '22222', edielAddresses: ['post@example.test'] }, approved: false, basis: null,
      }))) },
    setup: { companyId: id, hasSenderIdentity: true, sharedMailboxMode: 'shared_platform_mailbox' },
    brp: 'ready', approver: true, contact: true,
  }
}

describe('129 · bolagets uppgifter före intyget', () => {
  for (const [id, roles] of [
    ['11111111-1111-4111-8111-111111111111', ['supplier']],
    ['22222222-2222-4222-8222-222222222222', ['esco']],
    ['33333333-3333-4333-8333-333333333333', ['supplier', 'esco']],
  ] as const) {
    it('visar en lista oavsett antalet nätägare för ' + roles.join(' + '), () => {
      const props = fixture(id, [...roles])
      const rows = beforeAttestationRows(props)
      const html = renderToStaticMarkup(createElement(BeforeAttestation, props))
      const supplier = roles.some(role => role === 'supplier')
      expect(rows.filter(row => row.href.endsWith('#brp'))).toHaveLength(supplier ? 1 : 0)
      expect(html.includes('#actor-esett_status')).toBe(supplier)
      expect(html.includes('Energitjänst')).toBe(roles.some(role => role === 'esco'))
      expect(rows.some(row => row.href === '/admin/companies/' + id + '#email-avsändare')).toBe(true)
      expect(html).toContain('/admin/companies/' + id + '#driftkontakt')
      expect(html).toContain('#godkannare')
      expect(html).toContain('environment=production')
      expect(html).toContain('#p12-scope')
      expect(html).not.toMatch(/<form|<button|kontakt@example|post@example|12345/)
      for (const live of [false, true]) {
        const panel = renderToStaticMarkup(createElement(GridOwnerRoutes, {
          owners: owners.map(owner => ({ ...owner, agreements: live, metering: live })), live,
        }))
        expect(panel.match(/Ediel-id /g)).toHaveLength(170)
        expect(panel).toContain('42169')
        expect(panel).toContain(live ? 'öppna nätägare (170)' : 'inte är helt öppna (170)')
      }
    })
  }

  it('skiljer oläst från saknad och blandar inte uppgifter mellan bolag', () => {
    const input = fixture('a', ['supplier'])
    const rows = beforeAttestationRows({ ...input, setup: null, brp: null, approver: false, contact: null })
    expect(rows.find(row => row.href.endsWith('#brp'))?.status).toBe('Okänt')
    expect(rows.find(row => row.href.endsWith('#godkannare'))?.status).toBe('Åtgärda')
    expect(rows.find(row => row.href.endsWith('#driftkontakt'))?.status).toBe('Okänt')
    expect(beforeAttestationRows({ ...input, view: fixture('b', ['esco']).view })).toEqual([])
    expect(beforeAttestationRows({ ...input, setup: fixture('b', ['esco']).setup })).toEqual([])
    expect(beforeAttestationRows({ ...input, companyId: 'b' })).toEqual([])
  })

  it('kräver samma id för båda roller och ger aldrig ett intyg genom visning', () => {
    const input = fixture('a', ['supplier', 'esco'])
    if (!input.view) throw Error('missing fixture')
    for (const row of input.view.items) {
      if (row.actorRole === 'esco') row.identity.legalEdielId = '12346'
    }
    const rows = beforeAttestationRows(input)
    expect(rows.find(row => row.href.endsWith('#ediel-actor'))?.status).toBe('Åtgärda')
    expect(rows.find(row => row.href.endsWith('#p12-scope'))?.status).toBe('Kontrollera')
    expect(beforeAttestationRows({ ...input, view: null }).some(row => row.status === 'Okänt')).toBe(true)
  })
})
