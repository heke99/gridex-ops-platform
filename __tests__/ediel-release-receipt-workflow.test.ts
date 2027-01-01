// Workflowen för Ediel-releasekvittot kör scripts/ediel-release-receipt.mjs.
// Skriptet får bara lyckas vid 2xx, giltig JSON, ok === true och icke-tomt receiptId.
// Endast 409 ediel_release_receipt_wrong_deployment (deployen ännu inte befordrad)
// prövas om, med begränsat tak; allt annat fallerar direkt.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'
import { main, postReleaseReceipt, WRONG_DEPLOYMENT_ERROR } from '../scripts/ediel-release-receipt.mjs'

type Step = { name?: string; run?: string; uses?: string; env?: Record<string, string> }
type Workflow = { jobs: Record<string, { 'timeout-minutes': number; steps: Step[] }> }
const { load } = createRequire(import.meta.url)('js-yaml') as { load(source: string): Workflow }
const job = load(readFileSync('.github/workflows/ediel-release-receipt.yml', 'utf8')).jobs['release-receipt']
const step = job.steps.find((s) => s.name === 'Skriv releasekvittot')

const SHA = 'a'.repeat(40)
const OTHER_SHA = 'b'.repeat(40)
const SECRET = 'synthetic-secret-value'

function reply(status: number, body: unknown) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return { status, text: async () => text }
}

function harness(responses: Array<ReturnType<typeof reply> | Error>, options: Record<string, unknown> = {}) {
  const queue = [...responses]
  const fetch = vi.fn(async () => {
    const next = queue.shift()
    if (!next) throw new Error('no more responses')
    if (next instanceof Error) throw next
    return next
  })
  const sleep = vi.fn(async () => {})
  const lines: string[] = []
  const log = (line: string) => { lines.push(line) }
  const run = () => postReleaseReceipt({
    baseUrl: 'https://example.invalid/', secret: SECRET, releaseSha: SHA, ciRunId: '1-1', deploymentId: '1',
    retryIntervalMs: 30_000, retryCapMs: 600_000, fetch: fetch as unknown as typeof globalThis.fetch, sleep, log, ...options,
  })
  return { fetch, sleep, lines, run }
}

const wrongDeployment = reply(409, { ok: false, error: WRONG_DEPLOYMENT_ERROR, deployedSha: OTHER_SHA })
const success = reply(200, { ok: true, receiptId: 'r-1', capabilityFingerprint: 'f' })

describe('ediel-release-receipt.yml', () => {
  it('kör skriptet med jobbtimeout som rymmer omprövningstaket', () => {
    expect(step?.run).toBe('node scripts/ediel-release-receipt.mjs')
    expect(job.steps.some((s) => s.uses?.startsWith('actions/checkout@'))).toBe(true)
    expect(step?.env?.RECEIPT_SECRET).toBe('${{ secrets.EDIEL_RELEASE_RECEIPT_SECRET }}')
    expect(step?.env?.RECEIPT_RETRY_CAP_SECONDS).toContain("'600'")
    expect(job['timeout-minutes'] * 60).toBeGreaterThan(600 + 60)
  })
})

describe('postReleaseReceipt', () => {
  it('postar till endpointen med bearer-hemligheten och lyckas vid 2xx med ok och receiptId', async () => {
    for (const status of [200, 201]) {
      const h = harness([reply(status, { ok: true, receiptId: 'r-1' })])
      expect(await h.run()).toMatchObject({ ok: true })
      expect(h.fetch).toHaveBeenCalledWith('https://example.invalid/api/internal/ediel/release-receipt', expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: `Bearer ${SECRET}` }),
        body: JSON.stringify({ releaseSha: SHA, ciRunId: '1-1', deploymentId: '1', environment: 'production' }),
      }))
      expect(h.sleep).not.toHaveBeenCalled()
    }
  })

  it('väntar ut 409 wrong_deployment och lyckas när deployen blir live', async () => {
    const h = harness([wrongDeployment, wrongDeployment, success])
    expect(await h.run()).toMatchObject({ ok: true, body: { receiptId: 'r-1' } })
    expect(h.fetch).toHaveBeenCalledTimes(3)
    expect(h.sleep).toHaveBeenCalledTimes(2)
    expect(h.sleep).toHaveBeenCalledWith(30_000)
    expect(h.lines[0]).toContain('försök 1/21')
    expect(h.lines[0]).toContain(`körande sha ${OTHER_SHA}`)
    expect(h.lines[0]).toContain(`väntad sha ${SHA}`)
    expect(h.lines[1]).toContain('försök 2/21')
    expect(h.lines.join('\n')).not.toContain(SECRET)
  })

  it('fallerar direkt vid 409 med annan felkod', async () => {
    const h = harness([reply(409, { ok: false, error: 'ediel_release_receipt_conflict' }), success])
    const result = await h.run()
    expect(result).toMatchObject({ ok: false, status: 409 })
    expect(result.message).toContain('ediel_release_receipt_conflict')
    expect(h.fetch).toHaveBeenCalledTimes(1)
    expect(h.sleep).not.toHaveBeenCalled()
  })

  it('fallerar vid taket när deployen aldrig blir live', async () => {
    const h = harness(Array.from({ length: 30 }, () => wrongDeployment))
    const result = await h.run()
    expect(result.ok).toBe(false)
    expect(result.message).toContain(`deployen med sha ${SHA} blev inte live inom 600 s`)
    expect(result.message).toContain(`senast körande sha ${OTHER_SHA}`)
    expect(h.fetch).toHaveBeenCalledTimes(21)
    expect(h.sleep).toHaveBeenCalledTimes(20)
  })

  it('taket och intervallet är konfigurerbara', async () => {
    const h = harness(Array.from({ length: 10 }, () => wrongDeployment), { retryIntervalMs: 10_000, retryCapMs: 20_000 })
    expect((await h.run()).ok).toBe(false)
    expect(h.fetch).toHaveBeenCalledTimes(3)
    expect(h.sleep).toHaveBeenCalledWith(10_000)
  })

  it('fallerar direkt vid HTTP 500', async () => {
    const h = harness([reply(500, { ok: false, error: 'ediel_release_receipt_failed' }), success])
    expect(await h.run()).toMatchObject({ ok: false, status: 500 })
    expect(h.fetch).toHaveBeenCalledTimes(1)
    expect(h.sleep).not.toHaveBeenCalled()
  })

  it.each([
    ['icke-JSON', 200, '<html>error</html>'],
    ['ok false', 200, '{"ok":false,"receiptId":"r-1"}'],
    ['ok som sträng', 200, '{"ok":"true","receiptId":"r-1"}'],
    ['receiptId saknas', 200, '{"ok":true}'],
    ['tomt receiptId', 200, '{"ok":true,"receiptId":""}'],
    ['HTTP 302', 302, '{"ok":true,"receiptId":"r-1"}'],
    ['HTTP 401', 401, '{"ok":false,"error":"Unauthorized"}'],
    ['409 utan JSON', 409, 'conflict'],
  ])('fallerar direkt vid %s', async (_label, status, body) => {
    const h = harness([reply(status, body), success])
    expect((await h.run()).ok).toBe(false)
    expect(h.fetch).toHaveBeenCalledTimes(1)
  })

  it('prövar om transportfel ett begränsat antal gånger', async () => {
    const ok = harness([new TypeError('fetch failed'), success])
    expect((await ok.run()).ok).toBe(true)
    const fail = harness(Array.from({ length: 10 }, () => new TypeError('fetch failed')), { transportRetries: 2 })
    expect((await fail.run()).ok).toBe(false)
    expect(fail.fetch).toHaveBeenCalledTimes(3)
  })
})

describe('main', () => {
  it('fallerar utan hemlighet eller bas-URL och anropar inget', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect(await main({ RECEIPT_SECRET: '', RECEIPT_BASE_URL: 'https://example.invalid' } as unknown as NodeJS.ProcessEnv)).toBe(1)
      expect(await main({ RECEIPT_SECRET: SECRET, RECEIPT_BASE_URL: '' } as unknown as NodeJS.ProcessEnv)).toBe(1)
    } finally {
      spy.mockRestore()
    }
  })
})

it('binder produktionskontrollen och exportens kontrollsummor till samma release före kvittot', async () => {
  const proof = job.steps.findIndex(s => s.run?.includes('--deploy-proof "$RELEASE_SHA"'))
  expect(proof).toBeGreaterThan(-1)
  expect(proof).toBeLessThan(job.steps.findIndex(s => s === step))
  expect(job.steps[proof].env?.PRODUCTION_ORIGIN).toBe(step?.env?.RECEIPT_BASE_URL)
  const { releaseEvidence } = await import('../scripts/ediel-release-receipt.mjs')
  expect(releaseEvidence()).toEqual({
    schema: JSON.parse(readFileSync('supabase/schema.fingerprint.json','utf8')).sha256,
    types: expect.stringMatching(/^[a-f0-9]{64}$/),
    openapi: expect.stringMatching(/^[a-f0-9]{64}$/),
    version: JSON.parse(readFileSync('docs/openapi/staff-v1.json','utf8')).info.version,
  })
})
