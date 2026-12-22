// QB25 R12, owner decision F2 2026-12-22: after the binding the contract is extended automatically
// with a new fixed price or a variable monthly price, chosen by the company and told in a separate
// notice by the earlier of two months and 60 days ahead. Without a timely notice the price is not
// raised, no new binding arises, and the customer may leave without a fee.
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { renderContractDocument } from '@/lib/contract-documents/render'
import { buildContractDocumentValues } from '@/lib/customer-contracts/templateDocumentValues'
import { syntheticFacts } from './helpers/contractTemplateFacts'
import { OLD_PRICE_CONTINUES_SENTENCE, RENEWAL_MIX_VARIABLE_PERMISSION_SENTENCE, RENEWAL_VARIABLE_PERMISSION_SENTENCE } from '@/lib/contract-renewals/renewalPermission'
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

  it.each(CASES)('%s/%s: F2, förlängning till nytt fast pris eller rörligt månadspris, besked i tid och rätt att avsluta utan avgift', (productKey, kind) => {
    const text = textOf(productKey, kind)
    // The exact sentence the database looks for before a fixed price contract may change to a variable
    // monthly price. The mixed product has its own sentence: no such change is built for it.
    const permission = 'Elpriset efter bindningstiden är antingen ett nytt fast elpris eller ett rörligt månadspris.'
    expect(text.includes(permission)).toBe(productKey === 'fastpris')
    if (productKey === 'mixpris_fast') expect(text).toContain('Elpriset för den fasta andelen efter bindningstiden är antingen ett nytt fast elpris eller ett rörligt månadspris.')
    expect(text).toContain('förlängs det automatiskt när bindningstiden går ut')
    expect(text).toContain('Timpris eller kvartspris väljs aldrig automatiskt.')
    expect(text).toContain('tidigast 90 dagar och senast två månader, dock alltid minst 60 dagar, innan bindningstiden går ut')
    expect(text).toMatch(/skälen till och villkoren för ändringen.*Kundens rätt att avsluta avtalet utan avgift/)
    expect(text).toContain('Annars höjs inte priset. Det tidigare priset gäller då tills tiden i ett nytt meddelande har löpt ut.')
    expect(text).toContain('Ingen ny bindningstid och ingen ny brytavgift uppstår utan att Kunden uttryckligen har godkänt det.')
    expect(text).toMatch(/avsluta avtalet till bindningstidens slut .*utan avgift/)
    expect(text).not.toMatch(/gäller inte efter bindningstidens slut|nästkommande faktura/)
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

describe('F2: ett avtal utan automatisk förlängning säger vad som gäller när leveransen fortsätter', () => {
  it.each(CASES)('%s/%s: ingen ny bindningstid, inget avbrott, samma val och samma besked som ett avtal som förlängs', (productKey, kind) => {
    const text = textOf(productKey, kind, 24, ending(productKey, kind))
    const renewingText = textOf(productKey, kind)
    expect(text).toContain('Bindningstidens slut | 28 februari 2029')
    expect(text).toContain('Avtalet är tecknat från leveransstart till och med bindningstidens slut enligt avsnitt 2.')
    expect(text).toContain('förlängs inte till någon ny bindningstid')
    expect(text).toContain('varken har bytt elleverantör eller sagt upp avtalet avbryts inte leveransen')
    expect(text).not.toContain('förlängs det automatiskt')
    // Everything from the price sentence on is word for word the text of a contract that is extended.
    const marker = productKey === 'fastpris' ? RENEWAL_VARIABLE_PERMISSION_SENTENCE : RENEWAL_MIX_VARIABLE_PERMISSION_SENTENCE
    const rules = (value: string) => value.slice(value.indexOf(marker), value.indexOf('5.3 '))
    expect(rules(text)).toBe(rules(renewingText))
  })

  it.each(CASES)('%s/%s: båda varianterna har exakt meningarna som databasen söker efter, och bara sin egen', (productKey, kind) => {
    for (const text of [textOf(productKey, kind), textOf(productKey, kind, 24, ending(productKey, kind))]) {
      expect(text.includes(RENEWAL_VARIABLE_PERMISSION_SENTENCE)).toBe(productKey === 'fastpris')
      expect(text.includes(RENEWAL_MIX_VARIABLE_PERMISSION_SENTENCE)).toBe(productKey === 'mixpris_fast')
      expect(text).toContain(OLD_PRICE_CONTINUES_SENTENCE)
    }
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

describe('prisinformationslagen 7 a §: en rabatt beskrivs inte som en sänkning från ett ordinarie pris', () => {
  const dir = 'lib/contract-documents/starter-templates'
  const files = readdirSync(dir).filter((name) => /\.(private|business)\.md$/.test(name))

  it.each(files)('%s', (name) => {
    const source = readFileSync(`${dir}/${name}`, 'utf8')
    expect(source).not.toMatch(/ordinarie/i)
    expect(source).toContain('tillämpas avtalets priser och avgifter utan rabatt')
    if (name.includes('.private.')) expect(source).toContain('| Månadsavgift | {{pris.manadsavgift}} kr/månad |')
  })
})
