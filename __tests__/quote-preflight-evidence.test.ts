import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { verifyOpsQuoteReceipt, observedQuoteResponse, matchesPreflightQuoteResponse, verifyPreflightQuoteResponse } from '../e2e/production/helpers/quote-preflight.mjs'

const origin = 'https://website.example.invalid'
const selectedOffer = 'synthetic-selected-offer'
const annualKwh = 12_000
const scope = { origin, selectedOffer, annualKwh }
const requestBody = {
  offer_reference: selectedOffer, annual_consumption_kwh: annualKwh, price_area_code: 'SE3',
  quote_attempt_id: 'fc6dff0b-7619-456d-bac3-b40abaa9d425',
  address: 'syntetisk adress', resolution_token: 'syntetisk-resolutionstoken',
}
const upstream = '2546dab5-bb42-4fc7-b8b5-36606d760fb0'
const quote = {
  canonical_source: 'ops', price_area_code: 'SE3', annual_consumption_kwh: annualKwh,
  contract: { offer_reference: selectedOffer }, totalMonthlyCostInclVatSek: 525,
  pricing_snapshot_schema_version: 'gridex_contract_pricing_v6_selection',
  publication_revision: 23, pricing_snapshot_reference: 'synthetic-web-snapshot',
  ops_quote_reference: 'synthetic-ops-quote', pricing_token: 'synthetic-pricing-token',
}

function response(params: { url?: string; method?: string; status?: number; request?: unknown; data?: unknown } = {}) {
  return {
    url: () => params.url ?? origin + '/api/checkout/quote',
    status: () => params.status ?? 200,
    request: () => ({
      method: () => params.method ?? 'POST',
      postDataJSON: () => params.request ?? requestBody,
    }),
    json: async () => ({ data: params.data ?? quote, upstream_request_id: upstream }),
  }
}

describe('PROD‑215 positive quote evidence', () => {
  it('requires the exact matched response in the observed API calls', () => {
    const actual = response()
    const seen = new WeakSet<object>()
    expect(observedQuoteResponse(actual, seen)).toBeNull()
    seen.add(response())
    expect(observedQuoteResponse(actual, seen)).toBeNull()
    seen.add(actual)
    expect(observedQuoteResponse(actual, seen)).toBe(actual)
    expect(observedQuoteResponse(null, seen)).toBeNull()
  })

  it('proves observed Web quote with canonical OPS receipt and publication version, without raw request or credentials', async () => {
    const actual = response()
    expect(matchesPreflightQuoteResponse(actual, scope)).toBe(true)
    const evidence = await verifyPreflightQuoteResponse(actual, scope)
    expect(evidence).toMatchObject({
      canonical_source: 'ops', pathname: '/api/checkout/quote', status: 200, price_area: 'SE3',
      pricing_snapshot_schema_version: 'gridex_contract_pricing_v6_selection', publication_revision: 23,
      quote_binding_fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    for (const raw of [upstream, requestBody.address, requestBody.resolution_token, requestBody.quote_attempt_id,
      quote.pricing_snapshot_reference, quote.ops_quote_reference, quote.pricing_token]) {
      expect(JSON.stringify(evidence)).not.toContain(raw)
    }
  })

  it('keeps canonical zero and distinguishes absent publication revision from an observed revision', async () => {
    await expect(verifyPreflightQuoteResponse(response({
      data: { ...quote, publication_revision: null, totalMonthlyCostInclVatSek: 0 },
    }), scope)).resolves.toMatchObject({ publication_revision: null })
  })

  it.each([
    { url: 'https://website.example.invalid.local/api/checkout/quote' },
    { url: origin + '/api/checkout/context' },
    { url: origin + '/api/checkout/quote/validate' },
    { method: 'GET' },
    { request: { ...requestBody, offer_reference: 'other-offer' } },
    { request: { ...requestBody, annual_consumption_kwh: annualKwh + 100 } },
    { request: { ...requestBody, quote_attempt_id: null } },
  ])('does not use an unrelated response as positive evidence %#', async (params) => {
    expect(matchesPreflightQuoteResponse(response(params), scope)).toBe(false)
    await expect(verifyPreflightQuoteResponse(response(params), scope))
      .rejects.toThrow('quote_preflight_observation_missing')
  })

  it('rejects no observed response and errors even when the response matched the request', async () => {
    await expect(verifyPreflightQuoteResponse(null, scope)).rejects.toThrow('quote_preflight_observation_missing')
    await expect(verifyPreflightQuoteResponse(response({ status: 429 }), scope)).rejects.toThrow('quote_preflight_http_not_successful')
  })

  it.each([
    { canonical_source: 'website' },
    { price_area_code: 'SE4' },
    { contract: { offer_reference: 'other-offer' } },
    { annual_consumption_kwh: 10_000 },
    { ops_quote_reference: null },
    { pricing_snapshot_reference: null },
    { pricing_snapshot_schema_version: null },
    { pricing_snapshot_schema_version: 'gridex_contract_pricing_v999_selection' },
    { pricing_snapshot_schema_version: 'synthetic token pretending to be a schema' },
    { totalMonthlyCostInclVatSek: '525' },
    { publication_revision: -1 },
  ])('rejects an incomplete or mismatched quote response %#', async (change) => {
    await expect(verifyPreflightQuoteResponse(response({ data: { ...quote, ...change } }), scope))
      .rejects.toThrow('quote_preflight_evidence_incomplete')
  })

  it('does not forward diagnostic data from an unreadable provider body', async () => {
    const actual = { ...response(), json: async () => { throw new Error('test body includes a synthetic customer secret') } }
    await expect(verifyPreflightQuoteResponse(actual, scope)).rejects.toThrow(/^quote_preflight_evidence_incomplete$/)
  })
})

it('requires the original OPS response ID instead of the Web request ID', async () => {
  const localOnly = { ...response(), json: async () => ({ data: quote, request_id: upstream }) }
  await expect(verifyPreflightQuoteResponse(localOnly, scope)).rejects.toThrow('quote_preflight_evidence_incomplete')
})

it('matches only the original OPS issuance in the expected company and client', async () => {
  const proof = await verifyPreflightQuoteResponse(response(), scope)
  const expected = { companyId: 'company-a', clientId: 'client-a' }
  const row = {
    company_id: expected.companyId, api_client_id: expected.clientId,
    method: 'POST', route: '/api/v1/website/quote', status_code: 201,
    metadata: { request_id: upstream, quote_reference: quote.ops_quote_reference,
      offer_reference: selectedOffer, price_area: 'SE3', idempotency_replayed: false },
  }
  expect(verifyOpsQuoteReceipt(proof, row, expected)).toBe(true)
  const directory = mkdtempSync(join(tmpdir(), 'ops-quote-proof-'))
  try {
    const file = join(directory, 'evidence.json')
    const verify = (calls: object[]) => {
      writeFileSync(file, JSON.stringify({
        mode: 'live-customer-preflight', status: 'passed',
        checks: [{ name: 'quote_api_chain', status: 'passed', detail: { verified_quote: proof, observed_calls: calls } }],
      }))
      return spawnSync(process.execPath, ['scripts/verify-ops-quote-receipt.mjs', file], {
        input: JSON.stringify(row), encoding: 'utf8',
        env: { NODE_ENV: 'test', OPS_EXPECTED_COMPANY_ID: expected.companyId, OPS_EXPECTED_CLIENT_ID: expected.clientId },
      })
    }
    const ok = verify([{ pathname: proof.pathname, status: proof.status }])
    expect(ok.status).toBe(0)
    expect(ok.stdout).not.toContain(upstream)
    expect(verify([]).status).toBe(1)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
  for (const change of [{ company_id: 'other' }, { api_client_id: 'other' }, { status_code: 400 },
    { method: 'GET' }, { route: '/api/v1/website/quote/validate' }]) {
    expect(verifyOpsQuoteReceipt(proof, { ...row, ...change }, expected)).toBe(false)
  }
  for (const change of [{ request_id: requestBody.quote_attempt_id }, { quote_reference: 'other' },
    { offer_reference: 'other' }, { price_area: 'SE4' }, { idempotency_replayed: true }]) {
    expect(verifyOpsQuoteReceipt(proof, { ...row, metadata: { ...row.metadata, ...change } }, expected)).toBe(false)
  }
})
