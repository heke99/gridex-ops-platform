// masterplan-free: plan 20261219 avtalsmallar step B (the admin editor's preview, help and company settings rules).
// Pure modules only: the sample values render every starter template under every preview toggle,
// the identity numbers in the samples are valid but invented, every value is escaped in the HTML,
// a text with errors is refused with Swedish line-numbered messages, the help is built from the
// registry, and the company settings checks agree with the column constraints (20261222741000).
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { CONTRACT_DOCUMENT_FIELD_KEYS } from '@/lib/contract-documents/fields'
import { CONTRACT_DOCUMENT_CHECKBOX_KEYS, CONTRACT_DOCUMENT_CONDITION_KEYS, CONTRACT_DOCUMENT_PRODUCT_KEYS } from '@/lib/contract-documents/registry'
import { NEWLY_WRITTEN_STARTER_PRODUCTS, STARTER_CONTRACT_TEMPLATE_KEYS } from '@/lib/contract-documents/starterTemplates'
import { sha256Hex } from '@/lib/contract-documents/validate'
import { isValidSwedishFacilityId } from '@/lib/identity/swedish'
import { isValidSwedishOrganizationNumber, isValidSwedishPersonalNumber } from '@/lib/validation/customerFields'
import {
  CONTRACT_DOCUMENT_COMPANY_SETTINGS,
  contractDocumentCompanySettingApplicabilityText,
  isValidContractDocumentCompanySetting,
  validateContractDocumentCompanySettings,
} from '@/lib/contract-template-editor/companySettingsRules'
import { contractTemplateCheckboxHelp, contractTemplateConditionHelp, contractTemplateFieldHelp } from '@/lib/contract-template-editor/help'
import { renderContractTemplateHtmlPreview, renderContractTemplatePreviewDocument } from '@/lib/contract-template-editor/preview'
import { renderContractTemplatePdfPreview } from '@/lib/contract-template-editor/previewPdf'
import {
  SAMPLE_COMPANY_ORGANIZATION_NUMBER,
  SAMPLE_CUSTOMER_ORGANIZATION_NUMBER,
  SAMPLE_CUSTOMER_PERSONAL_NUMBER,
  SAMPLE_FACILITY_ID,
  SAMPLE_REPRESENTATIVE_PERSONAL_NUMBER,
  buildContractTemplateSampleValues,
  contractTemplateSampleCustomers,
  contractTemplateSampleToggleParams,
  defaultContractTemplateSampleToggles,
  parseContractTemplateSampleToggles,
  type ContractTemplateSampleToggles,
} from '@/lib/contract-template-editor/sampleValues'
import { starterSource } from './helpers/contractDocumentFixtures'

const NOW = new Date('2026-12-20T10:15:00.000Z')

describe('sample values', () => {
  it('use invented identities with valid check digits', () => {
    expect(isValidSwedishPersonalNumber(SAMPLE_CUSTOMER_PERSONAL_NUMBER)).toBe(true)
    expect(isValidSwedishPersonalNumber(SAMPLE_REPRESENTATIVE_PERSONAL_NUMBER)).toBe(true)
    expect(isValidSwedishFacilityId(SAMPLE_FACILITY_ID)).toBe(true)
    expect(isValidSwedishOrganizationNumber(SAMPLE_COMPANY_ORGANIZATION_NUMBER)).toBe(true)
    expect(isValidSwedishOrganizationNumber(SAMPLE_CUSTOMER_ORGANIZATION_NUMBER)).toBe(true)
    const values = buildContractTemplateSampleValues({ productKey: 'kvartspris', customerKind: 'private',
      toggles: defaultContractTemplateSampleToggles('kvartspris', 'private'), today: '2026-12-20' })
    expect(values.kund?.namn).toBe('Exempel Kund')
    expect(values.avtal?.leveransstart).toBe('2027-02-01')
    expect(JSON.stringify(values)).not.toMatch(/@(?!exempel)[a-z-]+\.(se|com)/)
  })

  it('render every starter template of the registry under every toggle combination', () => {
    let rendered = 0
    for (const { productKey, customerKind } of STARTER_CONTRACT_TEMPLATE_KEYS) {
      const sourceText = starterSource(productKey, customerKind)
      for (const customer of contractTemplateSampleCustomers(customerKind)) {
        for (const campaign of [false, true]) {
          for (const timeLimited of [false, true]) {
            for (const phone of [false, true]) {
              const requested: ContractTemplateSampleToggles = { customer, campaign, timeLimited, endsAtTerm: timeLimited && campaign, phone }
              const result = renderContractTemplateHtmlPreview({ sourceText, productKey, customerKind, toggles: requested, now: NOW })
              const label = `${productKey}.${customerKind} ${JSON.stringify(requested)}`
              expect(result.ok, label).toBe(true)
              if (!result.ok) continue
              expect(result.toggles.customer, label).toBe(customer)
              expect(result.toggles.phone, label).toBe(phone)
              if (productKey === 'fastpris') expect(result.toggles.timeLimited, label).toBe(true)
              expect(result.html, label).toContain(customerKind === 'private' ? 'Exempel Kund' : customer === 'sole_trader' ? 'Exempel Kunds Firma' : 'Exempel Kund AB')
              expect(result.html, label).not.toContain('{{')
              rendered += 1
            }
          }
        }
      }
    }
    // Every product of the registry: private x 1 customer + business x 2 customers, x 8 combinations.
    expect(STARTER_CONTRACT_TEMPLATE_KEYS).toHaveLength(CONTRACT_DOCUMENT_PRODUCT_KEYS.length * 2)
    expect(rendered).toBe(CONTRACT_DOCUMENT_PRODUCT_KEYS.length * (1 + 2) * 8)
  })

  it('show the customer phone only when the phone toggle is on, and the company phone always', () => {
    const sourceText = starterSource('rorligt_manadspris', 'private')
    const base = { sourceText, productKey: 'rorligt_manadspris' as const, customerKind: 'private' as const, now: NOW }
    const withPhone = renderContractTemplateHtmlPreview({ ...base, toggles: { phone: true } })
    const withoutPhone = renderContractTemplateHtmlPreview({ ...base, toggles: { phone: false } })
    expect(withPhone.ok && withPhone.html).toContain('070-000 00 00')
    expect(withoutPhone.ok && withoutPhone.html).not.toContain('070-000 00 00')
    expect(withoutPhone.ok && withoutPhone.html).toContain('010-000 00 00')
  })

  it('round-trip the toggles through query parameters', () => {
    const toggles: ContractTemplateSampleToggles = { customer: 'sole_trader', campaign: true, timeLimited: false, endsAtTerm: true, phone: true }
    const params = new URLSearchParams(contractTemplateSampleToggleParams(toggles))
    expect(parseContractTemplateSampleToggles((name) => params.get(name))).toEqual(toggles)
    expect(parseContractTemplateSampleToggles(() => 'okänt')).toEqual({})
  })
})

describe('preview', () => {
  it('escapes the template text and never renders raw markup', () => {
    const sourceText = starterSource('kvartspris', 'private').replace('# ', '# <script>alert(1)</script> & <b>fet</b> ')
    const result = renderContractTemplateHtmlPreview({ sourceText, productKey: 'kvartspris', customerKind: 'private', now: NOW })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.html).not.toContain('<script>')
    expect(result.html).toContain('&lt;script&gt;')
    expect(result.html).not.toContain('<b>fet</b>')
  })

  it('refuses a text with errors and explains them in Swedish with line numbers', () => {
    const sourceText = `${starterSource('kvartspris', 'private')}\n\nOkänt fält: {{kund.skostorlek}}\n`
    const result = renderContractTemplatePreviewDocument({ sourceText, productKey: 'kvartspris', customerKind: 'private', now: NOW })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('invalid')
    const issue = result.errors.find((item) => item.message.includes('kund.skostorlek'))
    expect(issue?.line).toBe(sourceText.split('\n').findIndex((line) => line.includes('kund.skostorlek')) + 1)
    expect(issue?.message).toMatch(/^Rad \d+:/)
  })

  it('refuses a text that is too long before validating it', () => {
    const result = renderContractTemplatePreviewDocument({ sourceText: 'x'.repeat(200_001), productKey: 'kvartspris', customerKind: 'private', now: NOW })
    expect(result).toMatchObject({ ok: false, reason: 'invalid', errors: [{ message: expect.stringMatching(/för lång/) }] })
  })

  it('renders an unsigned and an example-signed PDF, and refuses a text that does not match its hash', async () => {
    const sourceText = starterSource('rorligt_manadspris', 'business')
    const version = { versionId: '00000000-0000-4000-8000-0000000000f1', versionNumber: 3, productKey: 'rorligt_manadspris' as const,
      customerKind: 'business' as const, sourceText, bodySha256: sha256Hex(sourceText) }
    const unsigned = await renderContractTemplatePdfPreview({ version, signed: false, now: NOW })
    const signed = await renderContractTemplatePdfPreview({ version, signed: true, now: NOW })
    expect(unsigned).toMatchObject({ ok: true, fileName: 'avtalsmall-rorligt_manadspris-business-v3-osignerad.pdf' })
    expect(signed).toMatchObject({ ok: true, fileName: 'avtalsmall-rorligt_manadspris-business-v3-signerad-exempel.pdf' })
    if (!unsigned.ok || !signed.ok) return
    expect(unsigned.pdf.subarray(0, 5).toString()).toBe('%PDF-')
    expect(signed.pdf.byteLength).toBeGreaterThan(unsigned.pdf.byteLength)
    expect(await renderContractTemplatePdfPreview({ version: { ...version, bodySha256: 'f'.repeat(64) }, signed: false, now: NOW }))
      .toMatchObject({ ok: false, reason: 'integrity' })
  })
})

describe('help', () => {
  it('lists every field, condition and checkbox of the registry', () => {
    const fields = contractTemplateFieldHelp('kvartspris', 'business')
    expect(fields.map((field) => field.key).sort()).toEqual([...CONTRACT_DOCUMENT_FIELD_KEYS].sort())
    expect(contractTemplateConditionHelp().map((condition) => condition.key).sort()).toEqual([...CONTRACT_DOCUMENT_CONDITION_KEYS].sort())
    expect(contractTemplateCheckboxHelp('kvartspris', 'business').map((checkbox) => checkbox.key).sort())
      .toEqual([...CONTRACT_DOCUMENT_CHECKBOX_KEYS].sort())
    const phone = fields.find((field) => field.key === 'bolag.telefon')
    expect(phone).toMatchObject({ token: '{{bolag.telefon}}', required: true, condition: null })
  })

  it('marks the newly written starter products', () => {
    expect([...NEWLY_WRITTEN_STARTER_PRODUCTS].sort()).toEqual(['fastpris', 'portfoljpris', 'timpris'])
  })
})

describe('company settings rules', () => {
  it('trims, clears empty values and accepts what the column constraints accept', () => {
    expect(validateContractDocumentCompanySettings({ withdrawalInfoUrl: '  https://testkraft.example.se/angerratt ',
      districtCourt: ' Linköpings tingsrätt ', paymentMethod: '' })).toEqual({
      values: { withdrawalInfoUrl: 'https://testkraft.example.se/angerratt', districtCourt: 'Linköpings tingsrätt', paymentMethod: null },
      errors: {},
    })
  })

  it.each([
    ['withdrawalInfoUrl', 'http://testkraft.example.se/angerratt'],
    ['withdrawalInfoUrl', 'testkraft.example.se'],
    ['withdrawalInfoUrl', 'https://testkraft'],
    ['withdrawalInfoUrl', 'https://testkraft.example.se/ånger rätt'],
    ['districtCourt', 'Linköping'],
    ['districtCourt', 'tingsrätt'],
    ['districtCourt', 'Linköpings\ttingsrätt'],
    ['paymentMethod', 'x'],
    ['paymentMethod', 'F'.repeat(121)],
  ] as const)('refuses %s %j with a Swedish message', (key, value) => {
    const result = validateContractDocumentCompanySettings({ [key]: value })
    const setting = CONTRACT_DOCUMENT_COMPANY_SETTINGS.find((item) => item.key === key)!
    expect(result.errors[key]).toBe(setting.invalidMessage)
    expect(isValidContractDocumentCompanySetting(key, value.trim())).toBe(false)
  })

  it('names the template field of each setting and where it may be used', () => {
    expect(CONTRACT_DOCUMENT_COMPANY_SETTINGS.map((setting) => setting.field)).toEqual(['bolag.angerratt_webb', 'bolag.tingsratt', 'avtal.betalningssatt'])
    for (const setting of CONTRACT_DOCUMENT_COMPANY_SETTINGS) {
      expect(CONTRACT_DOCUMENT_FIELD_KEYS).toContain(setting.field)
      expect(contractDocumentCompanySettingApplicabilityText(setting.key)).toBe('alla mallar')
    }
  })
})
