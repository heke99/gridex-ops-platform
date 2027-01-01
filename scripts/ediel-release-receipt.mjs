#!/usr/bin/env node
// Skriver Ediel-releasekvittot efter deploy (Ediel-rättningsplanen steg 4).
// Anropas av .github/workflows/ediel-release-receipt.yml.
//
// deployment_status kan komma innan den nya Vercel-deployen är befordrad och
// svarar på produktionsadressen. Servern svarar då 409
// ediel_release_receipt_wrong_deployment (VERCEL_GIT_COMMIT_SHA != releaseSha).
// Endast det fallet väntas ut med begränsad omprövning; alla andra statusar och
// felkoder fallerar direkt. Serverns kontroll ändras inte.
//
// Hemligheten loggas aldrig, inte heller headers. SHA:er loggas.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

export const WRONG_DEPLOYMENT_ERROR = 'ediel_release_receipt_wrong_deployment'
export const DEFAULT_RETRY_INTERVAL_MS = 30_000
export const DEFAULT_RETRY_CAP_MS = 600_000
export const DEFAULT_REQUEST_TIMEOUT_MS = 60_000
export const DEFAULT_TRANSPORT_RETRIES = 5
export const DEFAULT_TRANSPORT_RETRY_DELAY_MS = 20_000

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

/**
 * Postar releasekvittot och prövar om enbart vid 409 wrong_deployment.
 * Returnerar { ok: true, body } eller { ok: false, message, status?, body? }.
 */
// Råa typfilen och en ordnad lista över de tre specifikationer som deploy-provet läser.
export function releaseEvidence() {
  const { currentDocumentationVersion: version } = createRequire(import.meta.url)('./lib/current-api-contract.cjs')
  const digest = bytes => createHash('sha256').update(bytes).digest('hex')
  const { sha256: schema } = JSON.parse(readFileSync('supabase/schema.fingerprint.json', 'utf8'))
  if (!/^[a-f0-9]{64}$/.test(schema)) throw new Error('schema_fingerprint_missing')
  const contracts = ['website-integration-v1', 'customer-portal-v1', 'staff-v1'].map(name =>
    [name, digest(readFileSync(`docs/openapi/${name}.json`))])
  return { schema, types: digest(readFileSync('supabase/database.types.ts')), version, openapi: digest(JSON.stringify(contracts)) }
}

export async function postReleaseReceipt({
  evidence = undefined,
  baseUrl,
  secret,
  releaseSha,
  ciRunId,
  deploymentId,
  environment = 'production',
  retryIntervalMs = DEFAULT_RETRY_INTERVAL_MS,
  retryCapMs = DEFAULT_RETRY_CAP_MS,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  transportRetries = DEFAULT_TRANSPORT_RETRIES,
  transportRetryDelayMs = DEFAULT_TRANSPORT_RETRY_DELAY_MS,
  fetch: fetchImpl = globalThis.fetch,
  sleep = defaultSleep,
  log = console.log,
}) {
  const url = `${String(baseUrl).replace(/\/+$/, '')}/api/internal/ediel/release-receipt`
  const payload = JSON.stringify({ releaseSha, ciRunId, deploymentId, environment, releaseEvidence: evidence })
  const maxAttempts = Math.floor(retryCapMs / retryIntervalMs) + 1
  let transportFailures = 0

  for (let attempt = 1; ; attempt += 1) {
    let response
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
        body: payload,
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(requestTimeoutMs) : undefined,
      })
    } catch (error) {
      // Transportfel (ingen HTTP-status) prövas om som tidigare curl --retry.
      transportFailures += 1
      const reason = error instanceof Error ? error.name : 'unknown'
      if (transportFailures > transportRetries) {
        return { ok: false, message: `Releasekvittot skrevs inte: transportfel efter ${transportFailures} försök (${reason}).` }
      }
      log(`Releasekvitto: transportfel (${reason}), nytt försök ${transportFailures}/${transportRetries} om ${transportRetryDelayMs / 1000} s.`)
      await sleep(transportRetryDelayMs)
      attempt -= 1
      continue
    }

    const text = await response.text()
    let body
    try {
      body = JSON.parse(text)
    } catch {
      body = undefined
    }
    const errorCode = body && typeof body === 'object' ? body.error : undefined

    if (response.status === 409 && errorCode === WRONG_DEPLOYMENT_ERROR) {
      const observed = body && typeof body.deployedSha === 'string' && body.deployedSha ? body.deployedSha : 'okänd'
      log(`Releasekvitto försök ${attempt}/${maxAttempts}: deployen är inte live ännu (HTTP 409 ${WRONG_DEPLOYMENT_ERROR}); körande sha ${observed}, väntad sha ${releaseSha}.`)
      if (attempt >= maxAttempts) {
        return {
          ok: false,
          status: 409,
          body,
          message: `Releasekvittot skrevs inte: deployen med sha ${releaseSha} blev inte live inom ${Math.round(retryCapMs / 1000)} s (${attempt} försök, senast körande sha ${observed}).`,
        }
      }
      await sleep(retryIntervalMs)
      continue
    }

    if (response.status < 200 || response.status > 299) {
      return { ok: false, status: response.status, body, message: `Releasekvittot skrevs inte (HTTP ${response.status}${errorCode ? ` ${errorCode}` : ''}).` }
    }
    if (body === undefined) {
      return { ok: false, status: response.status, message: 'Releasekvittot: svaret är inte giltig JSON.' }
    }
    if (!(body && body.ok === true && typeof body.receiptId === 'string' && body.receiptId.length > 0)) {
      return { ok: false, status: response.status, body, message: 'Releasekvittot: ok är inte true eller receiptId saknas.' }
    }
    return { ok: true, status: response.status, body }
  }
}

function summary(body) {
  if (!body || typeof body !== 'object') return ''
  const { ok, receiptId, capabilityFingerprint, error, deployedSha } = body
  return JSON.stringify({ ok, receiptId, capabilityFingerprint, error, deployedSha })
}

export async function main(env = process.env) {
  const secret = String(env.RECEIPT_SECRET ?? '')
  const baseUrl = String(env.RECEIPT_BASE_URL ?? '')
  if (!secret || !baseUrl) {
    console.log('::error::EDIEL_RELEASE_RECEIPT_SECRET eller EDIEL_RELEASE_RECEIPT_BASE_URL saknas.')
    return 1
  }
  const result = await postReleaseReceipt({
    baseUrl,
    secret,
    evidence: releaseEvidence(),
    releaseSha: String(env.RELEASE_SHA ?? ''),
    ciRunId: String(env.CI_RUN_ID ?? ''),
    deploymentId: String(env.DEPLOYMENT_ID ?? ''),
    retryIntervalMs: positiveInt(env.RECEIPT_RETRY_INTERVAL_SECONDS, DEFAULT_RETRY_INTERVAL_MS / 1000) * 1000,
    retryCapMs: positiveInt(env.RECEIPT_RETRY_CAP_SECONDS, DEFAULT_RETRY_CAP_MS / 1000) * 1000,
  })
  const line = summary(result.body)
  if (line) console.log(line)
  if (!result.ok) {
    console.log(`::error::${result.message}`)
    return 1
  }
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (error) => {
    console.log(`::error::Releasekvittot: oväntat fel (${error instanceof Error ? error.name : 'unknown'}).`)
    process.exit(1)
  })
}
