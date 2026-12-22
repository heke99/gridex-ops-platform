// QB25 R12, owner decision 2026-12-20 (§11.2 point 5): after the binding a fixed price never runs
// on. The contract continues automatically with a new fixed price that the customer is told about
// 60–90 days ahead, and the customer may leave without a fee.
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { renderContractDocument } from '@/lib/contract-documents/render'
import { buildContractDocumentValues } from '@/lib/customer-contracts/templateDocumentValues'
import { syntheticFacts } from './helpers/contractTemplateFacts'
import { starterSource, templateInput } from './helpers/contractDocumentFixtures'

const ISSUED_AT = '2027-02-03T10:00:00.000Z'
const CASES = [['fastpris', 'private'], ['fastpris', 'business'], ['mixpris_fast', 'private'], ['mixpris_fast', 'business']] as const

/** A renewing contract with a binding: open ended in the contract store (contractTerm), no end date. */
function renewing(productKey: (typeof CASES)[number][0], kind: 'private' | 'business', bindingMonths: number | null = 24) {
  const facts = syntheticFacts(productKey, kind)
  Object.assign(facts.contract, { termKind: 'tills_vidare', bindingMonths, automaticRenewal: true, endsOn: null })
  return buildContractDocumentValues(facts, { issuedAt: ISSUED_AT })
}

/** A fixed term: the contract store ends it on endsOn, without automatic renewal. */
function ending(productKey: (typeof CASES)[number][0], kind: 'private' | 'business') {
  const facts = syntheticFacts(productKey, kind)
  Object.assign(facts.contract, { termKind: 'tidsbestamt', bindingMonths: 24, automaticRenewal: false, endsOn: '2029-02-28' })
  return buildContractDocumentValues(facts, { issuedAt: ISSUED_AT })
}

function textOf(productKey: (typeof CASES)[number][0], kind: 'private' | 'business', bindingMonths: number | null = 24, built = renewing(productKey, kind, bindingMonths)): string {
  expect(built.missing).toEqual([])
  const doc = renderContractDocument({ template: templateInput(starterSource(productKey, kind), productKey, kind), values: built.values, issuedAt: ISSUED_AT })
  const text = (nodes: readonly { text: string }[]) => nodes.map((node) => node.text).join('')
  return doc.blocks.map((block) => {
    if (block.type === 'paragraph') return block.lines.map(text).join('\n')
    if (block.type === 'heading' || block.type === 'checkbox') return text(block.content)
    if (block.type === 'list') return block.items.map(text).join('\n')
    if (block.type === 'table') return block.rows.map((row) => `${text(row[0])} | ${text(row[1])}`).join('\n')
    return ''
  }).join('\n')
}

describe('R12: vad som gäller efter bindningstiden', () => {
  it.each(CASES)('%s/%s: ett avtal som löper vidare efter bindningen går att skicka och visar bindningen', (productKey, kind) => {
    const text = textOf(productKey, kind)
    expect(text).toContain('Bindningstid | 24 månader')
    // Start 1 March 2027: the last bound day is 28 February 2029; the new price applies from 1 March.
    expect(text).toContain('Bindningstidens slut | 28 februari 2029')
    expect(text).not.toContain('1 mars 2029')
  })

  it.each([['fastpris', 'private'], ['fastpris', 'business']] as const)('%s/%s: nytt fast pris automatiskt, besked i förväg och rätt att avsluta utan avgift', (productKey, kind) => {
    const text = textOf(productKey, kind)
    expect(text).not.toMatch(/Rörligt Månadspris|ingår ett nytt avtal/)
    expect(text).toContain('tidigast 90 dagar och senast 60 dagar innan bindningstiden går ut')
    expect(text).toMatch(/fortsätter avtalet automatiskt att gälla tills vidare med ett nytt fast elpris/)
    expect(text).toMatch(/fastprisprodukt för Kundens elområde/)
    expect(text).toContain('Det tidigare fasta elpriset gäller inte efter bindningstidens slut.')
    expect(text).toContain('Ingen ny bindningstid uppstår.')
    expect(text).toMatch(/avsluta avtalet till bindningstidens slut .*utan avgift/)
  })

  // Billing holds the fixed share from the binding end until a price is agreed (fixedPriceBindingEndedReview).
  it.each([['private'], ['business']] as const)('mixpris fast %s: ett nytt fast pris för den fasta andelen gäller först när det är överenskommet', (kind) => {
    const text = textOf('mixpris_fast', kind)
    expect(text).not.toMatch(/fortsätter avtalet automatiskt|bestämmer för avtalet|fastprisprodukt|Rörligt Månadspris|det nya fasta elpriset/)
    expect(text).toContain('tidigast 90 dagar och senast 60 dagar innan bindningstiden går ut')
    expect(text).toContain('Det tidigare fasta elpriset gäller inte efter bindningstidens slut, som är den sista bundna dagen.')
    expect(text).toMatch(/Ett nytt fast elpris för den fasta andelen väljs inte automatiskt\. Det gäller först när .+ och Kunden har kommit överens om det\./)
    expect(text).toContain('Ingen ny bindningstid uppstår utan att Kunden har godkänt den.')
    expect(text).toMatch(/avsluta avtalet till bindningstidens slut .*utan avgift/)
    expect(text).toContain('Den fasta och den rörliga andelen, påslaget och månadsavgiften ändras inte av att bindningstiden går ut.')
  })

  it('ett mixpris utan bindningstid visas fortfarande som tills vidare', () => {
    const text = textOf('mixpris_fast', 'private', null)
    expect(text).toContain('Avtalstid | Tills vidare')
    expect(text).not.toContain('Bindningstidens slut |')
  })

  it('ett fastpris utan bindningstid nekas fortfarande', () => {
    const built = renewing('fastpris', 'private', null)
    expect(() => renderContractDocument({ template: templateInput(starterSource('fastpris', 'private'), 'fastpris', 'private'), values: built.values, issuedAt: ISSUED_AT }))
      .toThrow(/bindningstid/)
  })
})

describe('QB25 P2: ett fastprisavtal utan automatisk förlängning beskrivs som ett avtal som upphör', () => {
  it.each(CASES)('%s/%s: avtalet upphör på slutdatumet och lovar inget om vad som följer', (productKey, kind) => {
    const text = textOf(productKey, kind, 24, ending(productKey, kind))
    expect(text).toContain('Bindningstidens slut | 28 februari 2029')
    expect(text).toContain('Avtalet gäller från leveransstart till och med bindningstidens slut enligt avsnitt 2.')
    expect(text).toContain('Avtalet upphör vid bindningstidens slut och förlängs inte automatiskt.')
    expect(text).toContain('Meddelandet anger vilken dag avtalet upphör.')
    expect(text).not.toMatch(/tills vidare|fortsätter avtalet|nytt fast elpris|fastprisprodukt|efter bindningstidens slut(?: enligt avsnitt 5\.2)?,? utgår/i)
    expect(text).not.toMatch(/får därefter|får .* justera/)
  })

  it.each(CASES)('%s/%s: ett avtal som löper vidare säger inte att det upphör', (productKey, kind) => {
    expect(textOf(productKey, kind)).not.toMatch(/Avtalet upphör vid bindningstidens slut|till och med bindningstidens slut enligt avsnitt 2/)
  })

  it.each([['private'], ['business']] as const)('mixpris fast %s utan bindningstid behåller texten om tills vidare', (kind) => {
    const text = textOf('mixpris_fast', kind, null)
    expect(text).toContain('Avtalet gäller tills vidare.')
    expect(text).not.toContain('Avtalet upphör vid bindningstidens slut')
  })

  it('en sparad mall utan avsnittet nekas för ett avtal som upphör, men fungerar för ett som löper vidare', () => {
    const old = starterSource('fastpris', 'private')
      .replace(/\{\{#om upphor_vid_slutdatum\}\}\n[\s\S]*?\n\{\{\/om\}\}\n/g, '')
      .replace(/\{\{#om loper_vidare\}\}\n([\s\S]*?)\n\{\{\/om\}\}\n/g, '$1\n')
    expect(old).not.toMatch(/upphor_vid_slutdatum|loper_vidare/)
    const render = (values: ReturnType<typeof ending>['values']) =>
      renderContractDocument({ template: templateInput(old, 'fastpris', 'private'), values, issuedAt: ISSUED_AT })
    expect(() => render(ending('fastpris', 'private').values)).toThrow(/upphör .*upphor_vid_slutdatum/)
    expect(render(renewing('fastpris', 'private').values).conditions.loper_vidare).toBe(true)
  })

  it('ett avtal med slutdatum utan uppgift om det upphör nekas i stället för att gissas', () => {
    const built = ending('fastpris', 'private')
    built.values.avtal.upphor_vid_slut = null
    expect(() => renderContractDocument({ template: templateInput(starterSource('fastpris', 'private'), 'fastpris', 'private'), values: built.values, issuedAt: ISSUED_AT }))
      .toThrow(/om avtalet upphör/)
  })
})
