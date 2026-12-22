// Contract templates (step A): the line markup parser with line-numbered
// errors, and every publish-time validation rule.
import { describe, expect, it } from 'vitest'

import { extractContractTemplateKeys, parseContractTemplate } from '@/lib/contract-documents/format'
import { contractTemplateValidationSha256, sha256Hex, validateContractTemplate } from '@/lib/contract-documents/validate'
import { CONTRACT_DOCUMENT_FIELDS, contractFieldRequiredIn } from '@/lib/contract-documents/fields'
import { CONTRACT_DOCUMENT_CHECKBOXES, CONTRACT_DOCUMENT_CONDITION_KEYS, CONTRACT_DOCUMENT_PRODUCT_KEYS } from '@/lib/contract-documents/registry'
import { lawSectionLines } from './helpers/contractDocumentFixtures'

type Product = (typeof CONTRACT_DOCUMENT_PRODUCT_KEYS)[number]
type Kind = 'private' | 'business'

/** The smallest template that passes validation for the product and kind. */
function minimal(productKey: Product, customerKind: Kind): string {
  const lines = ['# Avtal', '']
  for (const definition of Object.values(CONTRACT_DOCUMENT_FIELDS)) {
    if (!contractFieldRequiredIn(definition, productKey, customerKind)) continue
    const row = `| ${definition.label} | {{${definition.key}}} |`
    lines.push(...(definition.condition ? [`{{#om ${definition.condition}}}`, row, '{{/om}}'] : [row]))
  }
  lines.push('')
  if (customerKind === 'business') {
    lines.push('[ ] fullmakt.information: Kunden ger informationsfullmakt.', '', '[ ] fullmakt.byte: Kunden ger bytesfullmakt.', '')
  }
  if (productKey === 'kvartspris') lines.push('[ ] samtycke.kvartspris: Kunden samtycker till kvartspris.', '')
  if (productKey === 'timpris') lines.push('[ ] samtycke.timpris: Kunden samtycker till timpris.', '')
  lines.push(...lawSectionLines(productKey))
  lines.push('{{#om angerratt}}', '## Ångerrätt', '', 'Ångra inom 14 dagar.', '',
    '[ ] anger.tidig_start: Kunden begär tidig start.', '{{/om}}', '',
    '[ ] villkor.accept: Kunden godkänner villkoren.', '', '[[underskrift:kund]]', '')
  return lines.join('\n')
}

function codes(source: string, productKey: string = 'kvartspris', customerKind: string = 'private') {
  return validateContractTemplate({ sourceText: source, productKey, customerKind }).errors
    .map(({ code, line, key }) => ({ code, ...(line ? { line } : {}), ...(key ? { key } : {}) }))
}

describe('parseContractTemplate', () => {
  it('parses headings, paragraphs with line breaks, bullets, tables, bold, fields, checkboxes, nested conditions and signatures', () => {
    const source = [
      '# Avtal för {{kund.namn}}', //1
      '', //2
      'Första raden med **fet {{bolag.namn}}** text.', //3
      'Andra raden.', //4
      '', //5
      '- punkt ett', //6
      '- punkt **två**', //7
      '', //8
      '|| Villkor | Värde ||', //9
      '| Påslag | {{pris.paslag}} öre/kWh |', //10
      '{{#om kampanj}}', //11
      '| Kampanj | {{pris.kampanj}} |', //12
      '{{#om bolag_telefon}}', //13
      '| Telefon | {{bolag.telefon}} |', //14
      '{{/om}}', //15
      '{{/om}}', //16
      '| Betalning | {{avtal.betalningsvillkor}} dagar |', //17
      '', //18
      '{{#om angerratt}}', //19
      '### Ångerrätt', //20
      '{{#om bolag_telefon}}', //21
      'Ring oss.', //22
      '{{/om}}', //23
      '[ ] anger.tidig_start: Börja **genast**.', //24
      '{{/om}}', //25
      '', //26
      '[[underskrift:kund]]', //27
    ].join('\r\n')
    const result = parseContractTemplate(source)
    if (!result.ok) throw new Error(JSON.stringify(result.errors))
    const [title, paragraph, list, table, conditional, signature] = result.template.blocks
    expect(title).toEqual({ type: 'heading', level: 1, line: 1, content: [
      { type: 'text', text: 'Avtal för ', bold: false }, { type: 'field', key: 'kund.namn', bold: false }] })
    expect(paragraph).toEqual({ type: 'paragraph', line: 3, lines: [
      [{ type: 'text', text: 'Första raden med ', bold: false }, { type: 'text', text: 'fet ', bold: true },
        { type: 'field', key: 'bolag.namn', bold: true }, { type: 'text', text: ' text.', bold: false }],
      [{ type: 'text', text: 'Andra raden.', bold: false }],
    ] })
    expect(list).toMatchObject({ type: 'list', line: 6, items: [{ line: 6 }, { line: 7 }] })
    expect(table).toMatchObject({
      type: 'table', line: 9,
      rows: [
        { type: 'row', line: 10 },
        { type: 'row_conditional', condition: 'kampanj', line: 11, endLine: 16, rows: [
          { type: 'row', line: 12 },
          { type: 'row_conditional', condition: 'bolag_telefon', line: 13, endLine: 15, rows: [{ type: 'row', line: 14 }] },
        ] },
        { type: 'row', line: 17 },
      ],
    })
    expect(conditional).toMatchObject({ type: 'conditional', condition: 'angerratt', line: 19, endLine: 25, children: [
      { type: 'heading', level: 3, line: 20 },
      { type: 'conditional', condition: 'bolag_telefon', line: 21, endLine: 23 },
      { type: 'checkbox', key: 'anger.tidig_start', line: 24 },
    ] })
    expect(signature).toEqual({ type: 'signature', role: 'kund', line: 27 })
    expect(result.template.fieldKeys).toEqual(['avtal.betalningsvillkor', 'bolag.namn', 'bolag.telefon', 'kund.namn', 'pris.kampanj', 'pris.paslag'])
    expect(result.template.checkboxKeys).toEqual(['anger.tidig_start'])
    expect(result.template.conditionKeys).toEqual(['angerratt', 'bolag_telefon', 'kampanj'])
    expect(result.template.signatureRoles).toEqual(['kund'])
    expect(extractContractTemplateKeys(source)).toEqual({ fieldKeys: result.template.fieldKeys, checkboxKeys: ['anger.tidig_start'] })
  })

  it.each([
    ['', [{ code: 'tom_mall' }]],
    ['#### För djup', [{ code: 'ogiltig_rubrik', line: 1 }]],
    ['Text\n#', [{ code: 'ogiltig_rubrik', line: 2 }]],
    ['[ ] villkor.accept:', [{ code: 'ogiltig_kryssruta', line: 1 }]],
    ['[x] villkor.accept: Redan ikryssad', [{ code: 'ogiltig_kryssruta', line: 1 }]],
    ['[[underskrift:Kund]]', [{ code: 'ogiltigt_underskriftsblock', line: 1 }]],
    ['| a | b | c |', [{ code: 'ogiltig_tabellrad', line: 1 }]],
    ['|| bara en ||', [{ code: 'ogiltig_tabellrad', line: 1 }]],
    ['Hej {{ kund.namn }}', [{ code: 'ogiltigt_falt', line: 1 }]],
    ['Hej {{Kund.Namn}}', [{ code: 'ogiltigt_falt', line: 1 }]],
    ['Hej {{kund.namn}', [{ code: 'ogiltigt_falt', line: 1 }]],
    ['Text {{#om kampanj}} mitt i', [{ code: 'villkor_pa_egen_rad', line: 1 }]],
    ['Text [[underskrift:kund]]', [{ code: 'underskrift_pa_egen_rad', line: 1 }]],
    ['Rad\n**fet utan slut', [{ code: 'fet_stil_stangs_inte', line: 2 }]],
    ['A\n{{#om kampanj}}\nB', [{ code: 'villkor_stangs_inte', line: 2 }]],
    ['| a | b |\n{{#om kampanj}}\n| c | d |\n\nText', [{ code: 'villkor_stangs_inte', line: 2 }]],
    ['A\n{{/om}}', [{ code: 'villkor_utan_start', line: 2 }]],
    ['{{#om}}\nA\n{{/om}}', [{ code: 'ogiltigt_villkor', line: 1 }]],
    ['{{#om Kampanj!}}\nA\n{{/om}}', [{ code: 'ogiltigt_villkor', line: 1 }]],
  ])('reports %j with its line number', (source, expected) => {
    const result = parseContractTemplate(source)
    expect(result.ok).toBe(false)
    expect(result.errors.map(({ code, line }) => (line ? { code, line } : { code }))).toEqual(expected)
    for (const error of result.errors) if (error.line) expect(error.message).toMatch(new RegExp(`^Rad ${error.line}: `))
  })

  it('reports all errors, sorted by line', () => {
    const result = parseContractTemplate('#### a\nok\n| x |\n{{/om}}')
    expect(result.errors.map((error) => error.line)).toEqual([1, 3, 4])
  })
})

describe('validateContractTemplate', () => {
  it('accepts the minimal template for every product and kind, with a reproducible validation hash', () => {
    for (const productKey of CONTRACT_DOCUMENT_PRODUCT_KEYS) {
      for (const customerKind of ['private', 'business'] as const) {
        const source = minimal(productKey, customerKind)
        const result = validateContractTemplate({ sourceText: source, productKey, customerKind })
        expect({ productKey, customerKind, errors: result.errors }).toEqual({ productKey, customerKind, errors: [] })
        expect(result.bodySha256).toBe(sha256Hex(source))
        expect(result.validationSha256).toBe(contractTemplateValidationSha256({
          productKey, customerKind, bodySha256: result.bodySha256, fieldKeys: result.fieldKeys, checkboxKeys: result.checkboxKeys,
        }))
      }
    }
  })

  it('binds the validation hash to product, kind, text and keys', () => {
    const source = minimal('kvartspris', 'private')
    const a = validateContractTemplate({ sourceText: source, productKey: 'kvartspris', customerKind: 'private' }).validationSha256
    const b = validateContractTemplate({ sourceText: `${source}\nExtra.`, productKey: 'kvartspris', customerKind: 'private' }).validationSha256
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(b).not.toBe(a)
    const refused = validateContractTemplate({ sourceText: '', productKey: 'kvartspris', customerKind: 'private' })
    expect(refused.validationSha256).toBeNull()
  })

  it('refuses unknown products and customer kinds', () => {
    expect(codes('# A', 'elbil', 'private')).toEqual([{ code: 'okand_produkt' }])
    expect(codes('# A', 'kvartspris', 'consumer')).toEqual([{ code: 'okant_kundslag' }])
  })

  it('refuses unknown conditions, signature roles, fields and checkboxes with their line', () => {
    const base = minimal('rorligt_manadspris', 'private')
    expect(codes(`${base}\n{{#om sommar}}\nA\n{{/om}}`, 'rorligt_manadspris')).toEqual([
      { code: 'okant_villkor', line: base.split('\n').length + 1, key: 'sommar' }])
    expect(codes(`${base}\n[[underskrift:vittne]]`, 'rorligt_manadspris')).toEqual([
      { code: 'okant_underskriftsblock', line: base.split('\n').length + 1, key: 'vittne' }])
    expect(codes(`${base}\nHej {{kund.skostorlek}}`, 'rorligt_manadspris')).toEqual([
      { code: 'okant_falt', line: base.split('\n').length + 1, key: 'kund.skostorlek' }])
    expect(codes(`${base}\n[ ] villkor.annat: Något`, 'rorligt_manadspris')).toEqual([
      { code: 'okand_kryssruta', line: base.split('\n').length + 1, key: 'villkor.annat' }])
  })

  it('refuses fields and checkboxes that do not apply to the product or kind', () => {
    const base = minimal('rorligt_manadspris', 'private')
    const line = base.split('\n').length + 1
    expect(codes(`${base}\nAndel {{pris.fast_andel}}`, 'rorligt_manadspris')).toEqual([{ code: 'falt_galler_inte_produkten', line, key: 'pris.fast_andel' }])
    expect(codes(`${base}\nFöreträdare {{kund.foretradare}}`, 'rorligt_manadspris')).toEqual([{ code: 'falt_galler_inte_produkten', line, key: 'kund.foretradare' }])
    expect(codes(`${base}\n[ ] samtycke.kvartspris: Ja`, 'rorligt_manadspris')).toEqual([{ code: 'kryssruta_galler_inte_produkten', line, key: 'samtycke.kvartspris' }])
    expect(codes(`${base}\n[ ] bekraftelse.fast_pris: Ja`, 'rorligt_manadspris')).toEqual([{ code: 'kryssruta_galler_inte_produkten', line, key: 'bekraftelse.fast_pris' }])
    const fixed = minimal('fastpris', 'private')
    expect(codes(`${fixed}\nPåslag {{pris.paslag}}`, 'fastpris')).toEqual([{ code: 'falt_galler_inte_produkten', line: fixed.split('\n').length + 1, key: 'pris.paslag' }])
  })

  it('refuses an optional field or conditional checkbox outside its condition (owner decision 3)', () => {
    const base = minimal('rorligt_manadspris', 'private')
    const line = base.split('\n').length + 1
    for (const key of ['kund.telefon', 'kund.fakturaadress', 'pris.kampanj', 'avtal.slutdatum', 'anlaggning.arsforbrukning']) {
      expect(codes(`${base}\nVärde {{${key}}}`, 'rorligt_manadspris')).toEqual([{ code: 'falt_utanfor_villkor', line, key }])
    }
    // Inside the wrong condition is still outside its own.
    expect(codes(`${base}\n{{#om kampanj}}\nTelefon {{kund.telefon}}\n{{/om}}`, 'rorligt_manadspris'))
      .toEqual([{ code: 'falt_utanfor_villkor', line: line + 1, key: 'kund.telefon' }])
    // Every optional field has a condition, and every such condition is in the registry.
    for (const definition of Object.values(CONTRACT_DOCUMENT_FIELDS)) {
      if (definition.condition) expect(CONTRACT_DOCUMENT_CONDITION_KEYS).toContain(definition.condition)
    }
    const outside = base.replace('{{#om angerratt}}\n## Ångerrätt\n\nÅngra inom 14 dagar.\n\n[ ] anger.tidig_start: Kunden begär tidig start.\n{{/om}}',
      '{{#om angerratt}}\n## Ångerrätt\n\nÅngra inom 14 dagar.\n{{/om}}\n\n[ ] anger.tidig_start: Kunden begär tidig start.')
    expect(codes(outside, 'rorligt_manadspris').map((issue) => issue.code)).toEqual(['kryssruta_utanfor_villkor'])
  })

  it('refuses a checkbox used twice', () => {
    const base = minimal('rorligt_manadspris', 'private')
    const line = base.split('\n').length + 1
    expect(codes(`${base}\n[ ] villkor.accept: Igen`, 'rorligt_manadspris')).toEqual([{ code: 'dubbel_kryssruta', line, key: 'villkor.accept' }])
  })

  it('refuses a template without a required field', () => {
    const base = minimal('mixpris_forvaltat', 'private')
    const without = base.replace(/\| [^|]+ \| \{\{pris\.inkopsportfolj\}\} \|\n/, '')
    expect(codes(without, 'mixpris_forvaltat')).toEqual([{ code: 'obligatoriskt_falt_saknas', key: 'pris.inkopsportfolj' }])
    const fixed = minimal('fastpris', 'business').replace(/\{\{#om tidsbestamt\}\}\n\| [^|]+ \| \{\{avtal\.slutdatum\}\} \|\n\{\{\/om\}\}\n/, '')
    expect(codes(fixed, 'fastpris', 'business')).toEqual([{ code: 'obligatoriskt_falt_saknas', key: 'avtal.slutdatum' }])
  })

  it('refuses a dynamic-price template without its consent checkbox', () => {
    expect(codes(minimal('kvartspris', 'private').replace('[ ] samtycke.kvartspris: Kunden samtycker till kvartspris.\n', ''), 'kvartspris'))
      .toEqual([{ code: 'samtycke_saknas', key: 'samtycke.kvartspris' }])
    expect(codes(minimal('timpris', 'business').replace('[ ] samtycke.timpris: Kunden samtycker till timpris.\n', ''), 'timpris', 'business'))
      .toEqual([{ code: 'samtycke_saknas', key: 'samtycke.timpris' }])
    expect(CONTRACT_DOCUMENT_CHECKBOXES['samtycke.timpris']).toMatchObject({ evidence: 'dynamic_price_consent', required: true })
    expect(CONTRACT_DOCUMENT_CHECKBOXES['samtycke.kvartspris']).toMatchObject({ evidence: 'dynamic_price_consent', required: true })
  })

  it('refuses a template without terms acceptance, customer signature, withdrawal section or early-start checkbox', () => {
    const base = minimal('rorligt_manadspris', 'private')
    expect(codes(base.replace('[ ] villkor.accept: Kunden godkänner villkoren.\n', ''), 'rorligt_manadspris'))
      .toEqual([{ code: 'villkor_accept_saknas', key: 'villkor.accept' }])
    expect(codes(base.replace('[[underskrift:kund]]\n', '[[underskrift:bolag]]\n'), 'rorligt_manadspris'))
      .toEqual([{ code: 'kundunderskrift_saknas' }])
    expect(codes(base.replace('## Ångerrätt\n', ''), 'rorligt_manadspris')).toEqual([{ code: 'angerratt_saknas' }])
    const business = minimal('rorligt_manadspris', 'business')
    expect(codes(business.replace('## Ångerrätt\n', ''), 'rorligt_manadspris', 'business')).toEqual([{ code: 'angerratt_saknas' }])
    expect(codes(base.replace('[ ] anger.tidig_start: Kunden begär tidig start.\n', ''), 'rorligt_manadspris'))
      .toEqual([{ code: 'tidig_start_saknas', key: 'anger.tidig_start' }])
  })

  it('refuses a business template without the fullmakt section (owner decision 2)', () => {
    const business = minimal('rorligt_manadspris', 'business')
    expect(codes(business.replace('[ ] fullmakt.byte: Kunden ger bytesfullmakt.\n', ''), 'rorligt_manadspris', 'business'))
      .toEqual([{ code: 'fullmakt_saknas', key: 'fullmakt.byte' }])
    expect(codes(business.replace('[ ] fullmakt.information: Kunden ger informationsfullmakt.\n', ''), 'rorligt_manadspris', 'business'))
      .toEqual([{ code: 'fullmakt_saknas', key: 'fullmakt.information' }])
  })

  it('does not require a representative personnummer or BankID for business templates (owner decision 2)', () => {
    expect(contractFieldRequiredIn(CONTRACT_DOCUMENT_FIELDS['kund.foretradare'], 'kvartspris', 'business')).toBe(true)
    expect(contractFieldRequiredIn(CONTRACT_DOCUMENT_FIELDS['kund.foretradare_personnummer'], 'kvartspris', 'business')).toBe(false)
    expect(CONTRACT_DOCUMENT_FIELDS['kund.foretradare_personnummer'].condition).toBe('foretradare_personnummer')
    expect(contractFieldRequiredIn(CONTRACT_DOCUMENT_FIELDS['bolag.telefon'], 'kvartspris', 'private')).toBe(true)
  })

  it('reports Swedish messages for the editor', () => {
    const [issue] = validateContractTemplate({
      sourceText: minimal('kvartspris', 'private').replace('[ ] villkor.accept: Kunden godkänner villkoren.\n', ''),
      productKey: 'kvartspris', customerKind: 'private',
    }).errors
    expect(issue.message).toBe('Mallen måste ha kryssrutan där kunden godkänner avtalsvillkoren: [ ] villkor.accept: …')
  })
})
