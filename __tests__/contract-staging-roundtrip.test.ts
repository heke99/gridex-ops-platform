import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const project = 'aaaaaaaaaaaaaaaaaaaa'
const company = '00000000-0000-4000-8000-000000000100'
const actor = '00000000-0000-4000-8000-000000000200'
const offer = '00000000-0000-4000-8000-000000000300'
const baseUrl = `https://${project}.supabase.co`

// How the synthetic canonical view reports vat_rate. 'writer' mirrors the
// real gridex_upsert_internal_contract_offer normalization (schema.sql:
// percent 1..100 -> fraction, e.g. 25 -> 0.25); 'percent_leak' simulates a
// regression where the percent unit reaches the canonical row unchanged.
type CanonicalVat = 'writer' | 'percent_leak'

function runRoundtrip(overrides: Record<string, string> = {}, rejectCompany = false, canonicalVat: CanonicalVat = 'writer') {
  const preloader = `
    const baseUrl = ${JSON.stringify(baseUrl)};
    const offer = ${JSON.stringify(offer)};
    const company = ${JSON.stringify(company)};
    const canonicalVat = ${JSON.stringify(canonicalVat)};
    let payload;
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(input);
      const body = init.body ? JSON.parse(init.body) : null;
      const path = url.pathname;
      console.log('fixture request: ' + JSON.stringify({ origin: url.origin, path, query: Object.fromEntries(url.searchParams), body, redirect: init.redirect }));
      if (url.origin !== baseUrl || init.redirect !== 'error') throw new Error('Unknown synthetic destination');
      if (path === '/rest/v1/rpc/gridex_upsert_internal_contract_offer_v2') {
        payload = body.p_payload;
        return Response.json({ ok: true, company_id: ${rejectCompany ? 'null' : 'company'}, offer: { id: offer } });
      }
      if (path === '/rest/v1/canonical_internal_contract_offers_v') {
        const raw = Number(String(payload.vat_rate ?? 25).replace(',', '.'));
        const vat_rate = canonicalVat === 'writer' && raw > 1 && raw <= 100 ? raw / 100 : raw;
        return Response.json([{ ...payload, vat_rate, id: offer, company_id: company, contract_product_id: 'product', contract_product_version_id: 'version', version_series_id: 'series', currently_sellable: false }]);
      }
      if (path === '/rest/v1/rpc/gridex_delete_unused_contract') return Response.json({ ok: true });
      throw new Error('Unknown synthetic request');
    };
  `
  const env: NodeJS.ProcessEnv = {
    SUPABASE_URL: baseUrl,
    SUPABASE_SERVICE_ROLE_KEY: 'synthetic-fixture-key',
    GRIDEX_CONTRACT_TEST_COMPANY_ID: company,
    GRIDEX_CONTRACT_TEST_ACTOR_ID: actor,
    GRIDEX_E2E_STAGING_PROJECT_REF: project,
    GRIDEX_CONTRACT_TEST_CONFIRM_STAGING: 'YES',
    ...overrides,
    NODE_ENV: 'test',
  }
  const result = spawnSync(process.execPath, [
    '--experimental-strip-types',
    '--import', `data:text/javascript;base64,${Buffer.from(preloader).toString('base64')}`,
    'scripts/gridex-contract-staging-roundtrip.mjs',
  ], { cwd: process.cwd(), env, encoding: 'utf8', timeout: 15_000 })
  const requests = result.stdout?.split('\n').flatMap(line =>
    line.startsWith('fixture request: ') ? [JSON.parse(line.slice('fixture request: '.length))] : [],
  ) ?? []
  return { ...result, requests }
}

describe('staging contract roundtrip guarded writer', () => {
  it('loads the real production model only through the staging pricing module', () => {
    const script = `
      import { register } from 'node:module';
      import assert from 'node:assert/strict';
      register(new URL('./scripts/helpers/contract-staging-pricing-loader.mjs', import.meta.url));
      const { normalizeContractPricing } = await import('./lib/pricing/contractPricingVersioning.ts');
      const p = normalizeContractPricing({
        name: 'Inmatning', contractType: 'variable_quarterly', customerType: 'private', priceAreas: 'SE3',
        productionEnabled: true, productionVatRate: '0', productionCompensationOrePerKwh: '72,5',
      });
      assert.equal(p.snapshot.production.price_model.fixedOrePerKwh, '72.5');
      await assert.rejects(import('@/lib/production/priceModel'), { code: 'ERR_MODULE_NOT_FOUND' });
    `
    const result = spawnSync(process.execPath, [
      '--experimental-strip-types', '--input-type=module', '--eval', script,
    ], { cwd: process.cwd(), env: { NODE_ENV: 'test' }, encoding: 'utf8', timeout: 15_000 })
    expect(result.status, result.stderr).toBe(0)
  })

  it('uses the guarded draft writer, exact tenant read and ordinary cleanup only', () => {
    const result = runRoundtrip()
    expect(result.status, result.stderr).toBe(0)
    expect(result.requests.map(request => request.path)).toEqual([
      '/rest/v1/rpc/gridex_upsert_internal_contract_offer_v2',
      '/rest/v1/canonical_internal_contract_offers_v',
      '/rest/v1/rpc/gridex_delete_unused_contract',
    ])
    expect(result.requests[0].body).toMatchObject({
      p_company_id: company, p_actor_user_id: actor, p_offer_id: null,
      p_payload: {
        lifecycle_status: 'draft', energy_direction: 'consumption',
        channels: { internal: 'paused', website: 'paused', api: 'paused' },
        pricing_model: expect.any(String), monthly_fee_sek: 49.75,
      },
      p_pricing_snapshot: { energy_direction: 'consumption' },
    })
    expect(result.requests[1].query).toMatchObject({ id: `eq.${offer}`, company_id: `eq.${company}` })
    expect(result.requests[2].body).toEqual({ p_company_id: company, p_actor_user_id: actor, p_offer_id: offer })
  })

  it('accepts the canonical VAT fraction the writer stores for the percent the admin UI sends', () => {
    const result = runRoundtrip()
    expect(result.status, result.stderr).toBe(0)
    expect(result.requests[0].body.p_payload.vat_rate).toBe(25)
    expect(result.requests[0].body.p_pricing_snapshot).toMatchObject({ vat_rate: 0.25, vat_rate_percent: 25 })
  })

  it('fails, and still removes the draft, when the canonical row leaks the percent unit instead of the fraction', () => {
    const result = runRoundtrip({}, false, 'percent_leak')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('vat_rate mismatch: expected 0.25, got 25')
    expect(result.requests.map(request => request.path)).toEqual([
      '/rest/v1/rpc/gridex_upsert_internal_contract_offer_v2',
      '/rest/v1/canonical_internal_contract_offers_v',
      '/rest/v1/rpc/gridex_delete_unused_contract',
    ])
    expect(result.requests[2].body).toEqual({ p_company_id: company, p_actor_user_id: actor, p_offer_id: offer })
  })

  it.each<Record<string, string>>([
    { VERCEL_ENV: 'production' },
    { GRIDEX_CONTRACT_TEST_CONFIRM_STAGING: 'NO' },
    { SUPABASE_URL: 'https://other.example.invalid' },
    { GRIDEX_CONTRACT_TEST_COMPANY_ID: 'invalid-company' },
    { GRIDEX_CONTRACT_TEST_ACTOR_ID: 'invalid-actor' },
  ])('rejects an unapproved target or malformed identifiers before calling any port (%j)', overrides => {
    const result = runRoundtrip(overrides)
    expect(result.status).toBe(2)
    expect(result.requests).toEqual([])
  })

  it('stops without reading or deleting when the receipt cannot confirm the staging tenant', () => {
    const result = runRoundtrip({}, true)
    expect(result.status).toBe(1)
    expect(result.requests.map(request => request.path)).toEqual(['/rest/v1/rpc/gridex_upsert_internal_contract_offer_v2'])
  })
})
