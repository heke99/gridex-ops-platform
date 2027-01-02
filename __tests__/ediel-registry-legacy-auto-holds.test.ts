import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { legacyAutoHoldsSchema, previousElectricityHoldsSchema } from '@/lib/actor-registry/legacyAutoHolds'
import { LegacyAutoHolds, PreviousElectricityHolds } from '@/app/admin/ediel/actors/review/LegacyAutoHolds'

vi.mock('server-only', () => ({}))

const id = (n: number) => 'aa000000-0000-4000-8000-' + String(n).padStart(12, '0')
const hold = (n: number) => ({
  routeId: id(n), actorId: id(n + 1000), edielId: String(70000 + n), family: 'PRODAT',
  address: 'route-' + n + '@example.invalid', subaddress: null, reference: '',
  reason: 'legacy_market_unverified',
  before: { status: 'active', autoSend: true, verified: true },
  after: { status: 'needs_review', autoSend: false, verified: false },
  roleSha256: 'a'.repeat(64), rowSha256: 'b'.repeat(64),
})
function render(input: unknown) {
  const rows = legacyAutoHoldsSchema.parse(input)
  return renderToStaticMarkup(createElement(LegacyAutoHolds, { rows }))
}

it('shows all older active routes, including those without automatic sending, before any decision', () => {
  const input = Array.from({ length: 349 }, (_, n) => {
    const row = hold(n + 1)
    row.before.autoSend = n < 346
    return row
  })
  const html = render(input)
  expect(html).toContain('Från aktiv till behöver granskas · 349 vägar')
  expect(html).toContain('stängas av på 346 av dessa')
  expect(html).toContain('redan av på 3')
  expect(html.match(/Aktiv → Behöver granskas/g)).toHaveLength(349)
  expect(html.match(/På → Av/g)).toHaveLength(346)
  expect(html.match(/Av \(oförändrat\)/g)).toHaveLength(3)
  expect(html.match(/Ja → Nej/g)).toHaveLength(349)
  expect(html).toContain('route-1@example.invalid')
  expect(html).toContain('route-349@example.invalid')
  expect(html).not.toMatch(/<(form|button|a)\b/)
})

it('preserves both families and separate routes without exposing private keys or rendering input as HTML', () => {
  const row = { ...hold(1), edielId: '012345', address: '<b>text</b>', subaddress: 'ABC' }
  const input = [row, { ...row, routeId: id(2), family: 'UTILTS' }, { ...row, routeId: id(3), subaddress: null }]
  const rows = legacyAutoHoldsSchema.parse(input)
  const html = render(input)
  expect(rows).toHaveLength(3)
  for (const key of ['routeId', 'actorId', 'roleSha256', 'rowSha256', 'reason']) expect(rows[0]).not.toHaveProperty(key)
  expect(html.match(/012345/g)).toHaveLength(3)
  for (const value of ['Avtalsärenden', 'Mätvärden', 'ABC', 'Saknas', 'Tomt', '&lt;b&gt;text&lt;/b&gt;']) expect(html).toContain(value)
  expect(html).not.toContain('<b>text</b>')
})

it('keeps already stopped routes separate and does not invent a change to status or verification', () => {
  const input = ['blocked', 'inactive', 'needs_review'].map((status, i) => ({
    ...hold(i + 2), before: { status, autoSend: true, verified: true },
    after: { status, autoSend: false, verified: true },
  }))
  const html = render([hold(1), ...input])
  expect(html).toContain('Ytterligare 3 vägar')
  expect(html).toContain('Spärrad (oförändrat)')
  expect(html).toContain('Inaktiv (oförändrat)')
  expect(html).toContain('Behöver granskas (oförändrat)')
  expect(html.match(/Ja \(oförändrat\)/g)).toHaveLength(3)
  for (const row of input) {
    for (const change of [{ before: { ...row.before, autoSend: false } }, { after: { ...row.after, verified: false } },
      { after: { ...row.after, status: row.before.status === 'blocked' ? 'inactive' : 'blocked' } }]) {
      expect(legacyAutoHoldsSchema.safeParse([{ ...row, ...change }]).success).toBe(false)
    }
  }
})

it('requires explicit results and rejects a malformed or repeated route rather than dropping it', () => {
  expect(render([])).toContain('Simuleringen hittade inga äldre vägar')
  const row = hold(1)
  for (const input of [null, undefined, {}, [row, { ...row, routeId: row.routeId.toUpperCase() }]]) {
    expect(legacyAutoHoldsSchema.safeParse(input).success).toBe(false)
  }
  for (const change of [
    { actorId: null }, { routeId: 'bad' }, { edielId: '1234' }, { family: 'OTHER' }, { address: undefined },
    { rowSha256: 'a' }, { roleSha256: null }, { reason: 'other' }, { extra: 'unexpected' },
    { before: { ...row.before, status: 'test' } }, { after: { ...row.after, verified: true } },
    { after: { ...row.after, autoSend: true } }, { after: { ...row.after, status: 'blocked' } },
  ]) {
    expect(legacyAutoHoldsSchema.safeParse([hold(2), { ...row, ...change }]).success).toBe(false)
  }
})

const first = { priorPlanId: null, previousSha256: null, newSha256: 'c'.repeat(64), stops: [], results: [] }
const file = { ...first, priorPlanId: id(77), previousSha256: 'a'.repeat(64) }
const changed = {
  routeId: id(5), actorId: id(105), edielId: '70005', family: 'PRODAT', reason: 'changed_wire',
  address: 'previous@example.invalid', subaddress: 'ABC', reference: 'OLD',
  oldWireSha256: 'b'.repeat(64), candidateWireSha256: 'd'.repeat(64), rowSha256: 'f'.repeat(64),
  before: { status: 'active', autoSend: true, verified: true },
  held: { status: 'needs_review', autoSend: false, verified: false },
}
const replacement = {
  routeId: changed.routeId, disposition: 'same_id_new_wire', oldRightRetained: false,
  replacement: { address: 'current@example.invalid', subaddress: null, reference: 'NEW',
    status: 'active', verified: true, autoSend: false, wireSha256: changed.candidateWireSha256 },
}
const removed = { ...changed, routeId: id(7), edielId: '70007', reason: 'missing_owner', candidateWireSha256: null }
const missing = { routeId: removed.routeId, disposition: 'no_replacement', replacement: null, oldRightRetained: false }

function renderPrevious(input: unknown) {
  const { rows, previousSha256 } = previousElectricityHoldsSchema.parse(input)
  return renderToStaticMarkup(createElement(PreviousElectricityHolds, { rows, hasPrevious: previousSha256 !== null }))
}

it('separates the first file from an unchanged later file', () => {
  expect(renderPrevious(first)).toContain('ingen tidigare publicerad')
  expect(renderPrevious(file)).toContain('Ingen elväg från föregående fil')
  expect(previousElectricityHoldsSchema.safeParse({ ...first, stops: [changed], results: [replacement] }).success).toBe(false)
})

it('pairs the old route by ID even when results arrive out of order and shows replacements separately', () => {
  const input = { ...file, stops: [removed, changed], results: [replacement, missing] }
  const { rows } = previousElectricityHoldsSchema.parse(input)
  expect(rows.map(row => [row.edielId, row.disposition])).toEqual([['70005', 'same_id_new_wire'], ['70007', 'no_replacement']])
  expect(JSON.stringify(rows)).not.toContain(changed.routeId)
  expect(JSON.stringify(rows)).not.toContain(changed.candidateWireSha256)
  const html = renderPrevious(input)
  for (const text of [changed.address, replacement.replacement.address, 'Spärr under bytet', 'Automatisk sändning av',
    'Nya uppgifter på samma väg-id', 'Ingen ersättande väg', 'Nätägaren saknas', 'Behöver granskas']) expect(html).toContain(text)
  expect(html).not.toMatch(/<(form|button|a)\b/)
  expect(renderPrevious({ ...file, stops: [changed], results: [{ ...replacement, disposition: 'separate_route' }] }))
    .toContain('Separat ersättande väg')
})

it('rejects broken, duplicated or unbound decisions and any claim to an inherited right', () => {
  const valid = { ...file, stops: [changed], results: [replacement] }
  for (const delta of [
    { results: null }, { results: [] }, { priorPlanId: null }, { newSha256: file.previousSha256 },
    { results: [missing] }, { results: [replacement, replacement], stops: [changed, removed] },
    { results: [replacement, missing], stops: [changed, changed] },
    { stops: [{ ...changed, reason: 'missing_owner' }] },
    { stops: [{ ...changed, held: { ...changed.held, verified: true } }] },
    { stops: [{ ...changed, held: { ...changed.held, autoSend: true } }] },
    { results: [{ ...replacement, oldRightRetained: true }] },
    { results: [{ ...replacement, disposition: 'no_replacement' }] },
    ...[{ autoSend: true }, { verified: false }, { wireSha256: changed.oldWireSha256 }].map(patch =>
      ({ results: [{ ...replacement, replacement: { ...replacement.replacement, ...patch } }] })),
  ]) expect(previousElectricityHoldsSchema.safeParse({ ...valid, ...delta }).success).toBe(false)
})

it('preserves a manual block through a separate replacement', () => {
  const stops = [{ ...changed, before: { ...changed.before, status: 'blocked', autoSend: false },
    held: { ...changed.held, status: 'blocked' } }]
  const next = { ...replacement, disposition: 'separate_route' }
  expect(previousElectricityHoldsSchema.safeParse({ ...file, stops, results: [next] }).success).toBe(false)
  const results = [{ ...next, replacement: { ...next.replacement, status: 'blocked', verified: false } }]
  expect(renderPrevious({ ...file, stops, results })).toContain('Spärrad')
})
