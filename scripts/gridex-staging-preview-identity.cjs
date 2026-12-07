'use strict'

const { appendFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')

const shaPattern = /^[a-f0-9]{40}$/
const numberPattern = /^[1-9][0-9]*$/
const deploymentPattern = /^dpl_[A-Za-z0-9]+$/

function verifiedPreview({ head, origin, receipt }) {
  const { providerProjectId, deployment } = receipt ?? {}
  if (!deployment || ![null, 'preview'].includes(deployment.target) || deployment.readyState !== 'READY' ||
      !deploymentPattern.test(deployment.id || '')) throw Error('staging_preview_not_ready')
  if (!/^prj_[A-Za-z0-9]+$/.test(providerProjectId || '') || deployment.project?.id !== providerProjectId) {
    throw Error('staging_preview_project_unqualified')
  }
  if (!shaPattern.test(head) || deployment.meta?.githubCommitSha !== head ||
      typeof deployment.meta.githubCommitRef !== 'string' || !deployment.meta.githubCommitRef.trim()) {
    throw Error('staging_preview_checkout_mismatch')
  }
  if (!/^[a-z0-9-]+\.vercel\.app$/.test(deployment.url || '') || origin !== 'https://' + deployment.url) {
    throw Error('staging_preview_origin_mismatch')
  }
  return deployment.id
}

// Served-alias mode: a stable alias (for example a Vercel custom environment
// domain) has no immutable provider receipt in the repository. The deployment
// identity and revision are therefore read from what the alias itself serves:
// the deployment id that Next.js stamps on every asset URL (`?dpl=dpl_...`) and
// the build commit in the release manifest. The deployment id is read before
// and after the manifest so an alias swap during the check fails closed.
const aliasOriginPattern = /^https:\/\/[a-z0-9-]+\.vercel\.app$/
const servedDeploymentPattern = /[?&]dpl=(dpl_[A-Za-z0-9]+)/g

async function servedDeployment(origin, fetchImpl) {
  let html
  try {
    const response = await fetchImpl(origin + '/login', {
      redirect: 'error',
      cache: 'no-store',
      headers: { Accept: 'text/html' },
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok || response.redirected) throw Error()
    html = await response.text()
  } catch {
    throw Error('staging_alias_page_unavailable')
  }
  const ids = new Set(Array.from(String(html).matchAll(servedDeploymentPattern), match => match[1]))
  if (ids.size !== 1) throw Error('staging_alias_deployment_unidentified')
  const [id] = ids
  if (!deploymentPattern.test(id)) throw Error('staging_alias_deployment_unidentified')
  return id
}

async function servedManifest(origin, fetchImpl) {
  try {
    const response = await fetchImpl(origin + '/api/v1/openapi/release-manifest.json', {
      redirect: 'error',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok || response.redirected) throw Error()
    return await response.json()
  } catch {
    throw Error('staging_preview_manifest_unavailable')
  }
}

async function verifiedServedAlias({ head, origin, fetchImpl = fetch }) {
  if (!shaPattern.test(head || '')) throw Error('staging_preview_checkout_mismatch')
  if (!aliasOriginPattern.test(origin || '')) throw Error('staging_alias_origin_unqualified')
  const before = await servedDeployment(origin, fetchImpl)
  const manifest = await servedManifest(origin, fetchImpl)
  const after = await servedDeployment(origin, fetchImpl)
  if (before !== after) throw Error('staging_alias_deployment_changed_during_check')
  const served = typeof manifest?.build_commit === 'string' ? manifest.build_commit : ''
  if (served !== head) {
    const shown = shaPattern.test(served) ? served : 'unknown'
    throw Error('staging_preview_serving_revision_mismatch: the staging alias serves ' + shown +
      ' but this job tested ' + head + '. Redeploy the staging environment from the tested revision and rerun.')
  }
  return before
}

async function main() {
  const env = process.env
  const checkout = spawnSync('git', ['--no-replace-objects', 'rev-parse', 'HEAD'], { encoding: 'utf8' })
  const head = checkout.stdout?.trim()
  if (checkout.status !== 0 || !shaPattern.test(head || '') || head !== env.GRIDEX_E2E_EXPECTED_CHECKOUT_SHA) {
    throw Error('staging_job_checkout_mismatch')
  }
  const { GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, GITHUB_OUTPUT: output } = env
  if (!numberPattern.test(run || '') || !numberPattern.test(attempt || '') || !output) {
    throw Error('staging_preview_workflow_identity_missing')
  }

  const origin = String(env.GRIDEX_E2E_BROWSER_BASE_URL || '').trim().replace(/\/$/, '')
  if (env.GRIDEX_E2E_STAGING_IDENTITY_MODE === 'served-alias') {
    const deployment = await verifiedServedAlias({ head, origin })
    appendFileSync(output, 'preview_binding=' + [head, deployment, run, attempt].join(':') + '\n')
    console.log('Staging alias is serving the checked-out revision.')
    return
  }
  if (env.GRIDEX_E2E_STAGING_IDENTITY_MODE && env.GRIDEX_E2E_STAGING_IDENTITY_MODE !== 'provider-receipt') {
    throw Error('staging_preview_identity_mode_unknown')
  }

  let receipt
  try {
    receipt = JSON.parse(env.GRIDEX_E2E_BROWSER_PREVIEW_RECEIPT || '')
  } catch {
    throw Error('staging_preview_provider_receipt_missing')
  }
  const deployment = verifiedPreview({ head, origin, receipt })
  let manifest
  try {
    const response = await fetch(origin + '/api/v1/openapi/release-manifest.json', {
      redirect: 'error',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok || response.redirected) throw Error()
    manifest = await response.json()
  } catch {
    throw Error('staging_preview_manifest_unavailable')
  }
  if (manifest?.build_commit !== head) throw Error('staging_preview_serving_revision_mismatch')

  appendFileSync(output, 'preview_binding=' + [head, deployment, run, attempt].join(':') + '\n')
  console.log('Staging preview is serving the checked-out revision.')
}

module.exports = { verifiedPreview, verifiedServedAlias }

if (require.main === module) {
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
