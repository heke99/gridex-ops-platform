// No Ediel masterplan ID: owner decision 2026-12-02: tenant billing configuration in OPS
// Proved: the OPS form for payment terms and invoice profile is validated on the server (range 20–90 whole days,
// fixed choices, revision), and the values it saves resolve to exactly the payment terms and invoice profile
// the canonical readiness owner freezes (same keys, same precedence over older aliases and provider settings).
import { describe, expect, it } from 'vitest'
import {
  billingSettingsMissingFields,
  parseBillingSettingsForm,
  readCompanyBillingSettings,
  resolveBillingTermsAndProfile,
} from '@/lib/billing/billingSettingsModel'

function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

const valid = {
  expected_revision: '0',
  payment_terms_due_days: '30',
  distribution_method: 'customer_choice',
  ocr_policy: 'invoice_number',
  payment_reference_policy: 'ocr',
}

describe('parseBillingSettingsForm', () => {
  it('accepts whole days 20–90 and the fixed choices', () => {
    for (const days of ['20', '30', '90', ' 21 ']) {
      expect(parseBillingSettingsForm(form({ ...valid, payment_terms_due_days: days }))).toEqual({
        ok: true,
        expectedRevision: 0,
        values: { paymentTermsDueDays: Number(days.trim()), distributionMethod: 'customer_choice', ocrPolicy: 'invoice_number', paymentReferencePolicy: 'ocr' },
      })
    }
  })

  it('refuses days outside 20–90, decimals, exponents and empty input with a field error', () => {
    for (const days of ['', '-1', '0', '19', '91', '30.5', '1e1', 'abc', '0x10', '٣٠']) {
      const parsed = parseBillingSettingsForm(form({ ...valid, payment_terms_due_days: days }))
      expect(parsed, days).toMatchObject({ ok: false, fieldErrors: { paymentTermsDueDays: expect.stringContaining('minst 20 och högst 90') } })
    }
  })

  it('refuses choices outside the fixed lists, one error per field', () => {
    const parsed = parseBillingSettingsForm(form({ ...valid, distribution_method: 'fax', ocr_policy: '', payment_reference_policy: 'iban' }))
    expect(parsed).toEqual({
      ok: false,
      fieldErrors: {
        distributionMethod: 'Välj hur fakturor skickas.',
        ocrPolicy: 'Välj hur OCR-referensen skapas.',
        paymentReferencePolicy: 'Välj vilken betalningsreferens kunden anger.',
      },
    })
  })

  it('refuses a missing or invalid revision and duplicated fields', () => {
    expect(parseBillingSettingsForm(form({ ...valid, expected_revision: '' }))).toMatchObject({ ok: false, fieldErrors: { expectedRevision: expect.any(String) } })
    expect(parseBillingSettingsForm(form({ ...valid, expected_revision: '-1' }))).toMatchObject({ ok: false })
    const duplicated = form(valid)
    duplicated.append('payment_terms_due_days', '10')
    expect(parseBillingSettingsForm(duplicated)).toMatchObject({ ok: false, fieldErrors: { paymentTermsDueDays: expect.any(String) } })
  })
})

describe('saved settings resolve to the configuration the readiness owner freezes', () => {
  const saved = {
    payment_terms: { due_days: 30 },
    invoice_profile: {
      id: 'ops:company:r1', status: 'active', distribution_method: 'customer_choice', ocr_policy: 'invoice_number', payment_reference_policy: 'ocr',
      consolidation: { issuer_company_id: 'company', issuer_series_key: 'nordfin_issuer_test' },
    },
    settings_revision: { number: 1, saved_at: '2026-12-02T10:00:00.000Z', saved_by: 'actor' },
  }

  it('payment terms and profile come from the saved keys, in the field order that is hashed', () => {
    const resolved = resolveBillingTermsAndProfile([saved, { due_days: 10, invoice_profile_id: 'provider-profile' }], null)
    expect(resolved).toEqual({
      paymentTerms: { dueDays: 30, defaulted: false },
      billingProfileBase: { profileId: 'ops:company:r1', status: 'active', distributionMethod: 'customer_choice', ocrPolicy: 'invoice_number', paymentReferencePolicy: 'ocr' },
    })
    expect(Object.keys(resolved.paymentTerms)).toEqual(['dueDays', 'defaulted'])
    expect(Object.keys(resolved.billingProfileBase)).toEqual(['profileId', 'status', 'distributionMethod', 'ocrPolicy', 'paymentReferencePolicy'])
  })

  it('older aliases and provider settings still apply when the company has no saved value', () => {
    expect(resolveBillingTermsAndProfile([{}, { due_days: '20', ocr_policy: 'provider', default_payment_code: 'ocr' }], 'ready')).toEqual({
      paymentTerms: { dueDays: 20, defaulted: false },
      billingProfileBase: { profileId: null, status: 'ready', distributionMethod: null, ocrPolicy: 'provider', paymentReferencePolicy: 'ocr' },
    })
  })

  it('lists what is missing for the readiness owner', () => {
    expect(billingSettingsMissingFields(saved)).toEqual([])
    expect(billingSettingsMissingFields({})).toEqual(['payment_terms', 'invoice_profile_id', 'distribution_method', 'ocr_policy', 'payment_reference_policy'])
    // A stored term below the 20-day minimum (saved before the owner decision) is not usable and must be saved again.
    expect(billingSettingsMissingFields({ payment_terms: { due_days: 19 } })).toContain('payment_terms')
    expect(billingSettingsMissingFields({ payment_terms: { due_days: 20 } })).not.toContain('payment_terms')
    expect(billingSettingsMissingFields({ payment_terms: { due_days: 30 } })).toEqual(['invoice_profile_id', 'distribution_method', 'ocr_policy', 'payment_reference_policy'])
  })

  it('reads the saved revision and values for the form, and the issuer series only as a status', () => {
    expect(readCompanyBillingSettings(saved)).toEqual({
      revision: 1,
      savedAt: '2026-12-02T10:00:00.000Z',
      values: { paymentTermsDueDays: 30, distributionMethod: 'customer_choice', ocrPolicy: 'invoice_number', paymentReferencePolicy: 'ocr' },
      profileId: 'ops:company:r1',
      missing: [],
      consolidationIssuerConfigured: true,
    })
    expect(readCompanyBillingSettings(null)).toEqual({
      revision: 0, savedAt: null, values: null, profileId: null,
      missing: ['payment_terms', 'invoice_profile_id', 'distribution_method', 'ocr_policy', 'payment_reference_policy'],
      consolidationIssuerConfigured: false,
    })
  })
})
