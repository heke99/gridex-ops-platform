// N33, N34, N12, N15 and owner decision F2 (2026-12-22): what the law requires in the company's own
// contract templates (ellagen 9 kap. 14, 17, 18 b, 19, 23 a §§; elmarknadslagen (2026:1281) 12 kap.;
// distansavtalslagen 2 kap.). The company phone and website are mandatory, each required content is
// marked in the template, and the fourteen starter templates hold it.
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { ContractDocumentRenderError, renderContractDocument } from '@/lib/contract-documents/render'
import { renderContractDocumentHtml } from '@/lib/contract-documents/html'
import { contractDocumentLegalSectionsFor, type ContractDocumentCustomerKind, type ContractDocumentProductKey } from '@/lib/contract-documents/registry'
import { STARTER_CONTRACT_TEMPLATE_KEYS } from '@/lib/contract-documents/starterTemplates'
import { validateContractTemplate } from '@/lib/contract-documents/validate'
import { ISSUED_AT, starterSource, syntheticValues, templateInput } from './helpers/contractDocumentFixtures'

const KEYS = STARTER_CONTRACT_TEMPLATE_KEYS.map(({ productKey, customerKind }) => [productKey, customerKind] as const)
const errors = (sourceText: string, productKey: ContractDocumentProductKey, customerKind: ContractDocumentCustomerKind) =>
  validateContractTemplate({ sourceText, productKey, customerKind }).errors
const without = (source: string, marker: string) => source.split('\n').filter((line) => line.trim() !== marker).join('\n')

describe('bolagets telefon och webbplats är obligatoriska', () => {
  it.each(KEYS)('%s/%s: mallen nekas utan fältet', (product, kind) => {
    for (const key of ['bolag.telefon', 'bolag.webb']) {
      const found = errors(starterSource(product, kind).split('\n').filter((line) => !line.includes(`{{${key}}}`)).join('\n'), product, kind)
      expect(found.some((issue) => issue.key === key), key).toBe(true)
    }
  })

  it.each(KEYS)('%s/%s: avtalet skapas inte utan uppgiften', (product, kind) => {
    for (const key of ['telefon', 'webb'] as const) {
      const values = syntheticValues(product, kind)
      Object.assign(values.bolag, { [key]: null })
      expect(() => renderContractDocument({ template: templateInput(starterSource(product, kind), product, kind), values, issuedAt: ISSUED_AT }))
        .toThrow(ContractDocumentRenderError)
    }
  })

  it('en gammal mall med villkoret bolag_telefon får veta vad som ska ändras', () => {
    const source = starterSource('kvartspris', 'private') + '\n{{#om bolag_telefon}}\nTelefon: {{bolag.telefon}}\n{{/om}}\n'
    expect(errors(source, 'kvartspris', 'private').map((issue) => issue.code)).toContain('villkor_utgatt')
  })
})

describe('avsnitt som lagen kräver', () => {
  it.each(KEYS)('%s/%s: startmallen godkänns och varje borttagen markering nekas', (product, kind) => {
    const source = starterSource(product, kind)
    expect(errors(source, product, kind)).toEqual([])
    for (const section of contractDocumentLegalSectionsFor(product)) {
      const marker = `[[avsnitt:${section.key}]]`
      if (!source.includes(marker)) {
        // Only a product that is never sold with a term may leave out the sections about it.
        expect(section.when, marker).toBe('tidsbestamt')
        expect(source).not.toContain('{{#om tidsbestamt}}')
        continue
      }
      const found = errors(without(source, marker), product, kind).filter((issue) => issue.code === 'lagavsnitt_saknas')
      expect(found.map((issue) => issue.key), marker).toEqual([section.key])
      expect(found[0].message).toMatch(/Lagen kräver det \(.+\)\. .*startmallen\./)
    }
  })

  it('nekar ett avsnitt utan text och ett som bara visas ibland', () => {
    const source = starterSource('kvartspris', 'private')
    const empty = source.replace('[[avsnitt:tvist]]\n', '') + '\n\n[[avsnitt:tvist]]\n'
    expect(errors(empty, 'kvartspris', 'private').map((issue) => issue.key)).toContain('tvist')
    const campaign = `${without(source, '[[avsnitt:tvist]]')}\n\n{{#om kampanj}}\n[[avsnitt:tvist]]\nKunden kan vända sig till nämnden för prövning.\n{{/om}}\n`
    expect(errors(campaign, 'kvartspris', 'private').map((issue) => issue.key)).toContain('tvist')
    expect(errors(`${source}\n[[avsnitt:okant]]\nText som står här.\n`, 'kvartspris', 'private').map((issue) => issue.code)).toContain('okant_avsnitt')
  })

  it('en publicerad mall utan avsnitten stoppas vid utskick med ett besked om vad som ska göras', () => {
    const source = without(without(starterSource('kvartspris', 'private'), '[[avsnitt:tvist]]'), '[[avsnitt:klagomal]]')
    try {
      renderContractDocument({ template: templateInput(source, 'kvartspris', 'private'), values: syntheticValues('kvartspris', 'private'), issuedAt: ISSUED_AT })
      throw new Error('expected a refusal')
    } catch (error) {
      expect(error).toBeInstanceOf(ContractDocumentRenderError)
      const issues = (error as ContractDocumentRenderError).issues
      expect(issues.map((issue) => issue.code)).toEqual(['mallen_behover_uppdateras'])
      expect((error as Error).message).toMatch(/Avtalsmallar.*startmallen/)
    }
  })
})

describe('startmallarnas text', () => {
  const html = (product: ContractDocumentProductKey, kind: ContractDocumentCustomerKind, customer: 'private' | 'business' | 'sole_trader') =>
    renderContractDocumentHtml(renderContractDocument({ template: templateInput(starterSource(product, kind), product, kind),
      values: syntheticValues(product, kind, { soleTrader: customer === 'sole_trader' }), issuedAt: ISSUED_AT }), { checkboxes: {} })

  it.each(KEYS)('%s/%s: särskilt meddelande i tid, aldrig bara på fakturan, och markeringen syns inte', (product, kind) => {
    const source = starterSource(product, kind)
    expect(source).not.toMatch(/nästkommande faktura|övergår .*Rörligt Månadspris|gäller inte efter bindningstidens slut/)
    expect(source).toContain('Meddelandet är skilt från fakturan.')
    expect(source).toMatch(kind === 'private' || product === 'portfoljpris'
      ? /särskilt meddelande till Kunden senast två månader innan ändringen/
      : /särskilt meddelande till Kunden senast två veckor innan ändringen/)
    expect(source).toMatch(/skälen till och villkoren för ändringen.*rätt att säga upp avtalet utan avgift/)
    expect(html(product, kind, kind)).not.toContain('[[avsnitt')
  })

  it.each(KEYS)('%s/%s: ångerrätten säger var funktionen finns, ett års förlängning och har blanketten som bilaga', (product, kind) => {
    const shown = html(product, kind, kind === 'private' ? 'private' : 'sole_trader')
    expect(shown).toContain('Ångra avtalet här')
    expect(shown).toContain('på Mina sidor under Mina avtal')
    expect(shown).toContain('senast ett år efter den dag då ångerfristen annars skulle ha gått ut')
    expect(shown).toContain('Bilaga: Ångerblankett')
    if (kind === 'business') expect(html(product, kind, 'business')).not.toMatch(/Ångerblankett|Ångra avtalet här/)
  })

  it.each([['private'], ['business']] as const)('mixpris fast %s 3.6 beskriver möjligheter, kostnader och risker med den fasta delen', (kind) => {
    const source = starterSource('mixpris_fast', kind)
    const section = source.slice(source.indexOf('### 3.6 Möjligheter, kostnader och risker'), source.indexOf('## 4.'))
    expect(section).toMatch(/vet Kunden i förväg/)
    expect(section).toMatch(/Kundens kostnader består av/)
    expect(section).toMatch(/Om marknadspriset sjunker sänks inte det fasta elpriset/)
    expect(section).toMatch(/brytavgift/)
  })
})
