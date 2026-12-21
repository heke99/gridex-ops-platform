// Contract documents (step A): field formatting, VAT, derived share, refusal of
// missing values, HTML escaping, PDF determinism and the signing certificate.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decodePDFRawStream, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'

import {
  deriveVariableShare,
  formatSwedishDate,
  formatSwedishDateTime,
  normaliseVatRatePercent,
  resolveContractFields,
} from '@/lib/contract-documents/fields'
import { formatTrimmedSwedish, parseContractDecimal, roundRational } from '@/lib/contract-documents/numbers'
import {
  canonicalJson,
  ContractDocumentRenderError,
  plainText,
  renderContractDocument,
  verifyRenderedContractDocument,
  type RenderedContractDocument,
} from '@/lib/contract-documents/render'
import { escapeHtml, renderContractDocumentHtml } from '@/lib/contract-documents/html'
import { CONTRACT_DOCUMENT_PDF_PRODUCER, renderContractDocumentPdf } from '@/lib/contract-documents/pdf'
import { ContractDocumentStateError, maskPersonalNumber, resolveContractDocumentState } from '@/lib/contract-documents/state'
import { AGREEMENT_UNICODE_FONT_PATH } from '@/lib/customer-contracts/agreementPdf'
import { COMPANY_A, COMPANY_B, ISSUED_AT, syntheticValues, templateInput } from './helpers/contractDocumentFixtures'

const PRIVATE_SOURCE = `# Elhandelsavtal

## 1. Parter

**{{bolag.namn}}** ({{bolag.orgnr}})
{{bolag.adress}}, {{bolag.postnummer_ort}}, {{bolag.epost}}
{{#om bolag_telefon}}
Telefon: {{bolag.telefon}}
{{/om}}

| Kund | {{kund.namn}} |
| Personnummer | {{kund.personnummer}} |
| Adress | {{kund.adress}}, {{kund.postnummer_ort}} |
| E-post | {{kund.epost}} |
| Anläggning | {{anlaggning.adress}} ({{anlaggning.id}}, {{anlaggning.omrades_id}}, {{anlaggning.elomrade}}) |

[ ] fullmakt.information: Kunden ger {{bolag.kortnamn}} informationsfullmakt.

{{fullmakt.giltighet}}

## 2. Pris

|| Villkor | Värde ||
| Påslag | {{pris.paslag}} öre/kWh |
| Månadsavgift | {{pris.manadsavgift}} kr/månad |
| Leveransstart | {{avtal.leveransstart}} |
| Betalning | {{avtal.betalningsvillkor}} dagar |
| Uppsägning | {{avtal.uppsagningstid}} |
{{#om kampanj}}
| Kampanj | {{pris.kampanj}} |
| Period | {{pris.kampanjperiod}} |
{{/om}}

{{#om angerratt}}
## 3. Ångerrätt

Ångra inom 14 dagar.

[ ] anger.tidig_start: Kunden vill att leveransen börjar direkt.
{{/om}}

## 4. Underskrift

[ ] villkor.accept: Kunden godkänner villkoren.

[ ] samtycke.kvartspris: Kunden samtycker till kvartspris.

[[underskrift:kund]]

[[underskrift:bolag]]
`

function render(overrides: (values: ReturnType<typeof syntheticValues>) => void = () => {}, source = PRIVATE_SOURCE,
  productKey: 'kvartspris' | 'mixpris_fast' | 'fastpris' = 'kvartspris', customerKind: 'private' | 'business' = 'private') {
  const values = syntheticValues(productKey, customerKind, { timeLimited: false })
  overrides(values)
  return renderContractDocument({ template: templateInput(source, productKey, customerKind), values, issuedAt: ISSUED_AT })
}

function refusal(run: () => unknown): { code: string; key?: string }[] {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(ContractDocumentRenderError)
    return (error as ContractDocumentRenderError).issues.map(({ code, key }) => (key ? { code, key } : { code }))
  }
  throw new Error('expected a refusal')
}

function texts(doc: RenderedContractDocument): string {
  return doc.blocks.map((block) => {
    if (block.type === 'heading' || block.type === 'checkbox') return plainText(block.content)
    if (block.type === 'paragraph') return block.lines.map(plainText).join('\n')
    if (block.type === 'list') return block.items.map(plainText).join('\n')
    if (block.type === 'table') return block.rows.map((row) => row.map(plainText).join(' | ')).join('\n')
    return `[${block.role}]`
  }).join('\n')
}

const SIGNED = {
  signerName: 'Cecilia Exempel',
  signedAt: '2026-12-18T09:30:00.000Z',
  method: 'bankid' as const,
  personalNumber: '19900315-2346',
  verificationNumber: 'BANKID-ORDER-1',
}

function allChecked(doc: RenderedContractDocument): Record<string, boolean> {
  return Object.fromEntries(doc.checkboxes.map((checkbox) => [checkbox.key, true]))
}

describe('Swedish formatting', () => {
  it('formats dates, Stockholm times and decimals the Swedish way', () => {
    expect(formatSwedishDate('2027-02-03')).toBe('3 februari 2027')
    expect(formatSwedishDateTime('2027-02-03T13:05:00Z')).toBe('3 februari 2027 kl. 14:05')
    expect(formatSwedishDateTime('2026-07-01T10:00:00Z')).toBe('1 juli 2026 kl. 12:00')
    expect(formatTrimmedSwedish(parseContractDecimal('2,50'), 2)).toBe('2,5')
    expect(roundRational(parseContractDecimal('0.125'), 2)).toBe(BigInt(13))
    expect(roundRational(parseContractDecimal('-0.125'), 2)).toBe(BigInt(-13))
    expect(() => formatSwedishDate('2026-02-30')).toThrow()
  })

  it('normalises the VAT rate to a percent and refuses a fraction', () => {
    expect(formatTrimmedSwedish(normaliseVatRatePercent(25), 2)).toBe('25')
    expect(formatTrimmedSwedish(normaliseVatRatePercent('12,5'), 2)).toBe('12,5')
    expect(formatTrimmedSwedish(normaliseVatRatePercent(0), 2)).toBe('0')
    expect(() => normaliseVatRatePercent(0.25)).toThrow(/i procent/)
    expect(() => normaliseVatRatePercent(125)).toThrow()
  })
})

describe('field resolution', () => {
  const context = (customerKind: 'private' | 'business', productKey: 'kvartspris' | 'mixpris_fast' | 'mixpris_forvaltat' = 'kvartspris') =>
    ({ productKey, customerKind, vatRatePercent: normaliseVatRatePercent(25), identityToday: new Date(ISSUED_AT) })

  it('shows prices including VAT to a private customer and excluding VAT to a business, with one rounding', () => {
    const privateValues = syntheticValues('kvartspris', 'private')
    privateValues.pris.paslag = '2.48'
    privateValues.pris.manadsavgift = '39.20'
    const gross = resolveContractFields(['pris.paslag', 'pris.manadsavgift'], privateValues, context('private'))
    expect(gross.get('pris.paslag')!.text).toBe('3,10')
    expect(gross.get('pris.manadsavgift')!.text).toBe('49')
    const business = resolveContractFields(['pris.paslag', 'pris.manadsavgift'], syntheticValues('kvartspris', 'business'), context('business'))
    expect(business.get('pris.paslag')!.text).toBe('2,48')
    expect(business.get('pris.manadsavgift')!.text).toBe('39,20')
    // 0,999 × 1,25 = 1,24875 → 1,25 (no double rounding through 1,00 × 1,25).
    privateValues.pris.paslag = '0.999'
    expect(resolveContractFields(['pris.paslag'], privateValues, context('private')).get('pris.paslag')!.text).toBe('1,25')
  })

  it('derives the variable share as 100 minus the fixed or managed share and refuses a share outside 0–100', () => {
    const values = syntheticValues('mixpris_fast', 'private')
    values.pris.fast_andel = '62,5'
    expect(formatTrimmedSwedish(deriveVariableShare(values, 'mixpris_fast'), 2)).toBe('37,5')
    expect(resolveContractFields(['pris.rorlig_andel'], values, context('private', 'mixpris_fast')).get('pris.rorlig_andel')!.text).toBe('37,5')
    const managed = syntheticValues('mixpris_forvaltat', 'private')
    expect(formatTrimmedSwedish(deriveVariableShare(managed, 'mixpris_forvaltat'), 2)).toBe('30')
    values.pris.fast_andel = 120
    expect(() => resolveContractFields(['pris.rorlig_andel'], values, context('private', 'mixpris_fast'))).toThrow(/mellan 0 och 100/)
    values.pris.fast_andel = -1
    expect(() => deriveVariableShare(values, 'mixpris_fast')).toThrow(/mellan 0 och 100/)
    values.pris.fast_andel = null
    expect(() => deriveVariableShare(values, 'mixpris_fast')).toThrow(/saknas/)
  })

  it('refuses a missing value, an invalid identity number and text with line breaks, all reported together', () => {
    const values = syntheticValues('kvartspris', 'private')
    values.kund.epost = '  '
    values.kund.personnummer = '19900315-2347'
    values.kund.adress = 'Rad 1\nRad 2'
    try {
      resolveContractFields(['kund.epost', 'kund.personnummer', 'kund.adress', 'okand.nyckel'], values, context('private'))
      throw new Error('expected a refusal')
    } catch (error) {
      expect((error as { issues: { code: string; key: string }[] }).issues.map(({ code, key }) => `${code}:${key}`)).toEqual([
        'falt_saknar_varde:kund.epost',
        'ogiltigt_varde:kund.personnummer',
        'ogiltigt_varde:kund.adress',
        'okant_falt:okand.nyckel',
      ])
    }
  })

  it('formats identities and masks a personnummer', () => {
    const values = syntheticValues('kvartspris', 'business', { soleTrader: true })
    const resolved = resolveContractFields(['kund.orgnr', 'bolag.orgnr', 'kund.foretradare_personnummer'], values, context('business'))
    expect(resolved.get('bolag.orgnr')).toEqual({ key: 'bolag.orgnr', text: '559900-0006' })
    expect(resolved.get('kund.orgnr')).toEqual({ key: 'kund.orgnr', text: '121212-1212', masked: '121212-****' })
    expect(resolved.get('kund.foretradare_personnummer')).toEqual({ key: 'kund.foretradare_personnummer', text: '19850101-1236', masked: '19850101-****' })
    expect(maskPersonalNumber('199003152346')).toBe('19900315-****')
    expect(maskPersonalNumber('')).toBeNull()
  })
})

describe('renderContractDocument', () => {
  it('is deterministic, frozen, JSON-serialisable and hashed over canonical JSON', () => {
    const first = render()
    const second = render()
    expect(first).toEqual(second)
    expect(first.documentSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(Object.isFrozen(first)).toBe(true)
    expect(Object.isFrozen(first.blocks[0])).toBe(true)
    expect(JSON.parse(JSON.stringify(first))).toEqual(first)
    expect(verifyRenderedContractDocument(first)).toBe(true)
    const tampered = JSON.parse(JSON.stringify(first)) as RenderedContractDocument
    tampered.customerName = 'Någon annan'
    expect(verifyRenderedContractDocument(tampered)).toBe(false)
    expect(canonicalJson({ b: 1, a: [2, { d: undefined, c: 'x' }] })).toBe('{"a":[2,{"c":"x"}],"b":1}')
    expect(first.templateVersionId).toBe('11111111-1111-4111-8111-111111111111')
    expect(first.bodySha256).toBe(createHash('sha256').update(PRIVATE_SOURCE).digest('hex'))
    expect(first.issuedAtText).toBe('3 februari 2027 kl. 14:05')
  })

  it('keeps each tenant\'s company identity in its own document', () => {
    const a = render((values) => { values.bolag = { ...values.bolag, namn: COMPANY_A.namn, orgnr: COMPANY_A.orgnr } })
    const b = render((values) => { values.bolag = { ...values.bolag, namn: COMPANY_B.namn, orgnr: COMPANY_B.orgnr, kortnamn: COMPANY_B.kortnamn } })
    expect(a.companyName).toBe(COMPANY_A.namn)
    expect(b.companyName).toBe(COMPANY_B.namn)
    expect(texts(b)).not.toContain(COMPANY_A.namn)
    expect(a.documentSha256).not.toBe(b.documentSha256)
  })

  it('lists checkboxes with key, text, required flag and evidence kind', () => {
    const doc = render()
    expect(doc.checkboxes).toEqual([
      { key: 'fullmakt.information', text: `Kunden ger ${COMPANY_A.kortnamn} informationsfullmakt.`, required: false, evidence: 'poa_information' },
      { key: 'anger.tidig_start', text: 'Kunden vill att leveransen börjar direkt.', required: false, evidence: 'early_start_request' },
      { key: 'villkor.accept', text: 'Kunden godkänner villkoren.', required: true, evidence: 'terms_acceptance' },
      { key: 'samtycke.kvartspris', text: 'Kunden samtycker till kvartspris.', required: true, evidence: 'dynamic_price_consent' },
    ])
  })

  it('evaluates conditions from the values: optional rows and blocks appear only with a value', () => {
    const full = texts(render())
    expect(full).toContain('Telefon: 010-123 45 67')
    expect(full).toContain('Kampanj | Ingen månadsavgift')
    const bare = render((values) => {
      values.bolag.telefon = null
      values.pris.kampanj = null
      values.pris.kampanjperiod = null
    })
    expect(texts(bare)).not.toContain('Telefon')
    expect(texts(bare)).not.toContain('Kampanj')
    expect(bare.conditions).toMatchObject({ bolag_telefon: false, bolag_utan_telefon: true, kampanj: false, privat: true, angerratt: true })
  })

  it('refuses a missing value instead of leaving a placeholder', () => {
    expect(refusal(() => render((values) => { values.kund.epost = null }))).toEqual([{ code: 'falt_saknar_varde', key: 'kund.epost' }])
    expect(refusal(() => render((values) => { values.avtal.nummer = ' ' }))).toEqual([{ code: 'falt_saknar_varde', key: 'avtal.nummer' }])
    expect(refusal(() => render((values) => { values.vatRatePercent = 0.25 }))).toEqual([{ code: 'ogiltig_momssats', key: 'vatRatePercent' }])
  })

  it('refuses inconsistent terms and agreed terms the template cannot show', () => {
    expect(refusal(() => render((values) => { values.avtal.slutdatum = '2028-01-31' })))
      .toEqual([{ code: 'avtalstid_ofullstandig', key: 'avtal.slutdatum' }])
    expect(refusal(() => render((values) => { values.avtal.bindning_manader = 12; values.avtal.slutdatum = '2028-01-31' })))
      .toEqual([{ code: 'mallen_saknar_avtalstid', key: 'avtal.bindning_manader' }])
    expect(refusal(() => render((values) => { values.pris.kampanj = null })))
      .toEqual([{ code: 'kampanj_ofullstandig', key: 'pris.kampanj' }])
    const noCampaignSource = PRIVATE_SOURCE.replace(/\{\{#om kampanj\}\}[\s\S]*?\{\{\/om\}\}\n/, '')
    expect(refusal(() => render(() => {}, noCampaignSource))).toEqual([{ code: 'mallen_saknar_kampanj', key: 'pris.kampanj' }])
  })

  it('refuses a template whose text does not match its hash, and a template that fails validation', () => {
    const values = syntheticValues('kvartspris', 'private')
    const template = { ...templateInput(PRIVATE_SOURCE, 'kvartspris', 'private'), sourceText: `${PRIVATE_SOURCE}\nÄndrad.` }
    expect(refusal(() => renderContractDocument({ template, values, issuedAt: ISSUED_AT }))).toEqual([{ code: 'mallhash_stammer_inte' }])
    const invalid = PRIVATE_SOURCE.replace('[ ] villkor.accept: Kunden godkänner villkoren.\n', '')
    expect(refusal(() => render(() => {}, invalid))).toEqual([{ code: 'villkor_accept_saknas', key: 'villkor.accept' }])
  })

  it('shows the withdrawal block in a business document only for a sole trader', () => {
    const source = PRIVATE_SOURCE
      .replace('| Personnummer | {{kund.personnummer}} |', '| Organisationsnummer | {{kund.orgnr}} |\n| Företrädare | {{kund.foretradare}} |')
      .replace('[ ] fullmakt.information: Kunden ger {{bolag.kortnamn}} informationsfullmakt.',
        '[ ] fullmakt.information: Kunden ger {{bolag.kortnamn}} informationsfullmakt.\n\n[ ] fullmakt.byte: Kunden ger bytesfullmakt.')
    const business = (soleTrader: boolean) => renderContractDocument({
      template: templateInput(source, 'kvartspris', 'business'),
      values: syntheticValues('kvartspris', 'business', { soleTrader, timeLimited: false }),
      issuedAt: ISSUED_AT,
    })
    expect(texts(business(false))).not.toContain('Ångerrätt')
    expect(business(false).conditions).toMatchObject({ foretag: true, angerratt: false, enskild_firma: false })
    expect(texts(business(true))).toContain('Ångerrätt')
    expect(business(true).conditions).toMatchObject({ angerratt: true, enskild_firma: true })
  })

  it('requires a term and an end date for fastpris', () => {
    const source = PRIVATE_SOURCE
      .replace('| Påslag | {{pris.paslag}} öre/kWh |', '| Fast elpris | {{pris.fast_elpris}} öre/kWh |\n{{#om tidsbestamt}}\n| Avtalstid | {{avtal.bindning_manader}} månader |\n| Slutdatum | {{avtal.slutdatum}} |\n{{/om}}\n\n{{#om upphor_vid_slutdatum}}\nAvtalet upphör på slutdatumet.\n{{/om}}')
      .replace('[ ] samtycke.kvartspris: Kunden samtycker till kvartspris.', '[ ] bekraftelse.fast_pris: Kunden bekräftar det fasta priset.')
    const values = syntheticValues('fastpris', 'private', { timeLimited: false })
    expect(refusal(() => renderContractDocument({ template: templateInput(source, 'fastpris', 'private'), values, issuedAt: ISSUED_AT })))
      .toEqual([{ code: 'fastpris_kraver_avtalstid', key: 'avtal.bindning_manader' }])
    const timed = syntheticValues('fastpris', 'private', { timeLimited: true })
    const doc = renderContractDocument({ template: templateInput(source, 'fastpris', 'private'), values: timed, issuedAt: ISSUED_AT })
    expect(texts(doc)).toContain('Avtalstid | 24 månader')
    expect(texts(doc)).toContain('Slutdatum | 31 januari 2029')
    expect(texts(doc)).toContain('Avtalet upphör på slutdatumet.')
    expect(texts(doc)).toContain('Fast elpris | 105,50 öre/kWh')
  })
})

describe('signing state', () => {
  it('requires every required checkbox before a signature and refuses unknown keys', () => {
    const doc = render()
    expect(() => resolveContractDocumentState(doc, { checkboxes: { 'okand.ruta': true } })).toThrow(ContractDocumentStateError)
    expect(() => resolveContractDocumentState(doc, { checkboxes: { 'villkor.accept': true }, signature: SIGNED }))
      .toThrow(/samtycke\.kvartspris/)
    const resolved = resolveContractDocumentState(doc, { checkboxes: allChecked(doc), signature: SIGNED })
    expect(resolved.signature).toEqual({
      signerName: 'Cecilia Exempel',
      signedAtText: '18 december 2026 kl. 10:30',
      methodLabel: 'BankID',
      maskedPersonalNumber: '19900315-****',
      verificationNumber: 'BANKID-ORDER-1',
    })
  })

  it('accepts a business representative signing without BankID or personnummer and shows only existing evidence', () => {
    const doc = render()
    const resolved = resolveContractDocumentState(doc, {
      checkboxes: allChecked(doc),
      signature: { signerName: 'Bertil Exempel', signedAt: '2026-12-18T09:30:00.000Z', method: 'email_link' },
    })
    expect(resolved.signature).toMatchObject({ signerName: 'Bertil Exempel', maskedPersonalNumber: null, verificationNumber: null })
    const html = renderContractDocumentHtml(doc, { checkboxes: allChecked(doc), signature: { signerName: 'Bertil Exempel', signedAt: '2026-12-18T09:30:00.000Z', method: 'email_link' } })
    expect(html).toContain('Bertil Exempel')
    expect(html).toContain('Elektronisk signering via personlig länk')
    expect(html).not.toMatch(/<p>Personnummer /)
    expect(html).not.toContain('<p>Verifikation ')
  })
})

describe('renderContractDocumentHtml', () => {
  it('escapes every value and text', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;')
    const doc = render((values) => {
      values.kund.namn = '<script>alert("x")</script>'
      values.pris.kampanj = `Rabatt & "gratis" <b>`
    })
    const html = renderContractDocumentHtml(doc, { checkboxes: {} })
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
    expect(html).toContain('Rabatt &amp; &quot;gratis&quot; &lt;b&gt;')
    expect(html).toContain(`data-document-sha256="${doc.documentSha256}"`)
  })

  it('masks personnummer by default, shows the company issue block and the checkbox state', () => {
    const doc = render()
    const preview = renderContractDocumentHtml(doc, { checkboxes: { 'villkor.accept': true } })
    expect(preview).toContain('19900315-****')
    expect(preview).not.toContain('19900315-2346')
    expect(renderContractDocumentHtml(doc, { checkboxes: {} }, { maskIdentities: false })).toContain('19900315-2346')
    expect(preview).toContain(`För ${COMPANY_A.namn}`)
    expect(preview).toContain('Utfärdat elektroniskt 3 februari 2027 kl. 14:05')
    expect(preview).toMatch(/value="villkor\.accept"[^>]*checked/)
    expect(preview).toContain('Kundens underskrift')
    const interactive = renderContractDocumentHtml(doc, { checkboxes: {} }, { interactive: true })
    expect(interactive).toMatch(/value="villkor\.accept"[^>]*required/)
  })
})

function embeddedFontPrograms(pdf: PDFDocument): Uint8Array[] {
  const programs: Uint8Array[] = []
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (object instanceof PDFDict && object.get(PDFName.of('FontFile2'))) {
      const stream = pdf.context.lookup(object.get(PDFName.of('FontFile2'))) as PDFRawStream
      programs.push(decodePDFRawStream(stream).decode())
    }
  }
  return programs
}

describe('renderContractDocumentPdf', () => {
  it('is byte-deterministic and has no dates in its metadata', async () => {
    const doc = render()
    const first = await renderContractDocumentPdf(doc, { checkboxes: { 'villkor.accept': true } })
    const second = await renderContractDocumentPdf(doc, { checkboxes: { 'villkor.accept': true } })
    expect(Buffer.compare(first, second)).toBe(0)
    const raw = first.toString('latin1')
    expect(raw).not.toMatch(/CreationDate|ModDate/)
    const pdf = await PDFDocument.load(first, { updateMetadata: false })
    expect(pdf.getProducer()).toBe(CONTRACT_DOCUMENT_PDF_PRODUCER)
    expect(pdf.getTitle()).toBe(doc.title)
  })

  it('embeds the whole Noto Sans font unchanged, because the subsetter corrupts its glyphs', async () => {
    const doc = render()
    const pdf = await PDFDocument.load(await renderContractDocumentPdf(doc, { checkboxes: {} }), { updateMetadata: false })
    const programs = embeddedFontPrograms(pdf)
    expect(programs).toHaveLength(1)
    const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
    expect(sha(programs[0])).toBe(sha(readFileSync(AGREEMENT_UNICODE_FONT_PATH)))
  })

  it('adds the signing certificate page only when signed', async () => {
    const doc = render()
    const unsigned = await PDFDocument.load(await renderContractDocumentPdf(doc, { checkboxes: allChecked(doc) }), { updateMetadata: false })
    const signedBytes = await renderContractDocumentPdf(doc, { checkboxes: allChecked(doc), signature: SIGNED })
    const signed = await PDFDocument.load(signedBytes, { updateMetadata: false })
    expect(signed.getPageCount()).toBe(unsigned.getPageCount() + 1)
    await expect(renderContractDocumentPdf(doc, { checkboxes: {}, signature: SIGNED })).rejects.toThrow(ContractDocumentStateError)
  })
})
