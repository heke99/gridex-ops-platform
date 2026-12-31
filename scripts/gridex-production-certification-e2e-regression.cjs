#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')

function read(relativePath) {
  const fullPath = path.join(root, relativePath)
  if (!fs.existsSync(fullPath)) throw new Error(`Missing production E2E file: ${relativePath}`)
  return fs.readFileSync(fullPath, 'utf8')
}

function requireText(source, needle, label) {
  if (!source.includes(needle)) throw new Error(`${label}: missing ${JSON.stringify(needle)}`)
}

function rejectText(source, needle, label) {
  if (source.includes(needle)) throw new Error(`${label}: forbidden ${JSON.stringify(needle)}`)
}

function jobSection(source, jobName, nextJobName = null) {
  const startToken = `\n  ${jobName}:\n`
  const start = source.indexOf(startToken)
  if (start < 0) throw new Error(`Missing workflow job: ${jobName}`)
  if (!nextJobName) return source.slice(start)
  const endToken = `\n  ${nextJobName}:\n`
  const end = source.indexOf(endToken, start + startToken.length)
  if (end < 0) throw new Error(`Missing workflow job after ${jobName}: ${nextJobName}`)
  return source.slice(start, end)
}

const workflow = read('.github/workflows/production-certification-e2e.yml')
const config = read('playwright.production-certification.config.mjs')
const preflight = read('e2e/production/preflight.spec.mjs')
const tenantBootstrap = read('e2e/production/tenant-bootstrap.spec.mjs')
const tenantAdminVerify = read('e2e/production/tenant-admin-verify.spec.mjs')
const liveCustomerPreflight = read('e2e/production/live-customer-preflight.spec.mjs')
const evidence = read('e2e/production/helpers/evidence.mjs')
const organizationNumberHelper = read('e2e/production/helpers/swedish-organization-number.mjs')
read('scripts/gridex-synthetic-org-number-regression.mjs')

requireText(workflow, 'workflow_dispatch:', 'production workflow must be manual-only')
rejectText(workflow, 'pull_request:', 'production workflow must never run on pull requests')
rejectText(workflow, 'push:', 'production workflow must never run on pushes')
rejectText(workflow, 'schedule:', 'production workflow must never run on a schedule')
requireText(workflow, 'confirm_production', 'production workflow confirmation gate')
requireText(workflow, 'CREATE_SYNTHETIC_TENANT', 'synthetic tenant mutation confirmation gate')
requireText(workflow, 'VERIFIED_TENANT_ADMIN_MANUALLY', 'manual Strato tenant-admin checkpoint gate')
requireText(workflow, 'AUTHORIZED_LIVE_CUSTOMER', 'live customer authorization gate')
requireText(workflow, 'https://app.gridex.se', 'production OPS target pin')
requireText(workflow, 'https://gridex.se', 'Gridex tenant website target pin')
requireText(workflow, 'environment: production-e2e', 'production GitHub Environment boundary')

const preflightJob = jobSection(workflow, 'preflight', 'tenant-bootstrap')
const tenantBootstrapJob = jobSection(workflow, 'tenant-bootstrap', 'tenant-admin-verify')
const tenantAdminJob = jobSection(workflow, 'tenant-admin-verify', 'live-customer-preflight')
const liveQuoteJob = jobSection(workflow, 'live-customer-preflight')

for (const secret of [
  'GRIDEX_E2E_CUSTOMER_ADDRESS',
  'GRIDEX_E2E_CUSTOMER_POSTAL_CODE',
  'GRIDEX_E2E_CUSTOMER_CITY',
  'GRIDEX_E2E_CUSTOMER_ANNUAL_KWH',
]) {
  rejectText(preflightJob, secret, 'platform preflight must not receive customer fixture secrets')
  rejectText(tenantBootstrapJob, secret, 'tenant bootstrap must not receive customer fixture secrets')
  rejectText(tenantAdminJob, secret, 'tenant-admin verification must not receive customer fixture secrets')
  requireText(liveQuoteJob, secret, 'live quote must receive only required customer fixture secrets')
}

for (const secret of [
  'GRIDEX_E2E_SUPERADMIN_EMAIL',
  'GRIDEX_E2E_SUPERADMIN_PASSWORD',
]) {
  rejectText(tenantAdminJob, secret, 'tenant-admin verification must not receive superadmin credentials')
  rejectText(liveQuoteJob, secret, 'live quote job must not receive superadmin credentials')
}
for (const secret of [
  'GRIDEX_E2E_TENANT_ADMIN_EMAIL',
  'GRIDEX_E2E_TENANT_ADMIN_PASSWORD',
]) {
  requireText(tenantAdminJob, secret, 'tenant-admin verification credential wiring')
  rejectText(liveQuoteJob, secret, 'live quote job must not receive tenant-admin credentials')
}

for (const [key, value] of [
  ['trace', "trace: 'off'"],
  ['screenshot', "screenshot: 'off'"],
  ['video', "video: 'off'"],
]) {
  requireText(config, value, `PII-safe Playwright ${key}`)
}
requireText(config, "retries: 0", 'production browser must not silently replay mutations')
requireText(config, "workers: 1", 'production browser mutation serialization')

requireText(preflight, "mode: 'preflight'", 'production preflight evidence')
requireText(preflight, 'superadmin_email_fingerprint', 'production preflight identity fingerprinting')
rejectText(preflight, 'GRIDEX_E2E_CUSTOMER_PERSON_NUMBER', 'preflight must not load customer PII')

requireText(tenantBootstrap, 'GRIDEX E2E Certification', 'synthetic tenant unmistakable naming')
requireText(tenantBootstrap, 'syntheticSwedishOrganizationNumber(runId)', 'tenant bootstrap deterministic Swedish organization-number fixture')
requireText(tenantBootstrap, 'isValidSwedishOrganizationNumber(organizationNumber)', 'tenant bootstrap validates its organization-number fixture before mutation')
requireText(tenantBootstrap, 'synthetic_org_number_valid', 'tenant bootstrap records organization-number validation evidence')
requireText(tenantBootstrap, 'organization_number_fingerprint', 'tenant bootstrap must fingerprint organization number evidence')
rejectText(tenantBootstrap, '.fill(`E2E-${suffix}`)', 'legacy invalid E2E organization-number fixture')
requireText(tenantBootstrap, "status: 'waiting_external'", 'tenant bootstrap durable external wait state')
requireText(tenantBootstrap, "waiting_for: 'tenant_admin_invitation_email_verification'", 'tenant invitation wait reason')
requireText(tenantBootstrap, 'tenant_admin_email_fingerprint', 'tenant admin PII-safe fingerprint evidence')
rejectText(tenantBootstrap, 'GRIDEX_E2E_CUSTOMER_PERSON_NUMBER', 'tenant bootstrap must not load customer PII')

requireText(organizationNumberHelper, "createHash('sha256')", 'synthetic organization-number deterministic seed hashing')
requireText(organizationNumberHelper, 'luhnCheckDigit', 'synthetic organization-number Luhn calculation')
requireText(organizationNumberHelper, 'isValidSwedishOrganizationNumber', 'synthetic organization-number validator')
requireText(organizationNumberHelper, "const base = `559${serial}`", 'synthetic organization-number safe organization prefix')

const organizationNumberRegression = spawnSync(
  process.execPath,
  ['scripts/gridex-synthetic-org-number-regression.mjs'],
  {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  },
)
if (organizationNumberRegression.status !== 0) {
  const detail = String(
    organizationNumberRegression.stderr || organizationNumberRegression.stdout || '',
  ).trim()
  throw new Error(
    `Synthetic Swedish organization-number regression failed${detail ? `: ${detail}` : '.'}`,
  )
}

requireText(tenantAdminVerify, "mode: 'tenant-admin-verify'", 'tenant-admin verification evidence')
requireText(tenantAdminVerify, 'tenant_admin_email_fingerprint', 'tenant-admin evidence fingerprint')
requireText(tenantAdminVerify, 'platform_company_admin_denied', 'tenant admin platform-company denial assertion')
requireText(tenantAdminVerify, 'platform_go_live_denied', 'tenant admin platform-go-live denial assertion')
requireText(tenantAdminVerify, 'same_tenant_and_release_as_bootstrap', 'tenant-admin verification must match the bootstrap receipt')
requireText(tenantAdminJob, 'inputs.bootstrap_run_id', 'tenant-admin verification must name the bootstrap run')
requireText(tenantAdminVerify, 'mutation_attempted: false', 'tenant-admin verification must be read-only')
rejectText(tenantAdminVerify, 'GRIDEX_E2E_SUPERADMIN_PASSWORD', 'tenant-admin verification must not load superadmin password')
rejectText(tenantAdminVerify, 'GRIDEX_E2E_CUSTOMER_PERSON_NUMBER', 'tenant-admin verification must not load customer identity')

requireText(liveCustomerPreflight, "mode: 'live-customer-preflight'", 'live customer quote preflight evidence')
requireText(liveCustomerPreflight, 'GRIDEX_E2E_CUSTOMER_ADDRESS', 'live quote needs real address secret')
requireText(liveCustomerPreflight, 'GRIDEX_E2E_CUSTOMER_POSTAL_CODE', 'live quote needs real postal-code secret')
requireText(liveCustomerPreflight, 'GRIDEX_E2E_CUSTOMER_CITY', 'live quote needs real city secret')
requireText(liveCustomerPreflight, 'GRIDEX_E2E_CUSTOMER_ANNUAL_KWH', 'live quote needs real annual consumption secret')
requireText(liveCustomerPreflight, 'contract_submission_attempted: false', 'live quote must stop before contract submission')
requireText(liveCustomerPreflight, 'customer_account_created: false', 'live quote must stop before customer account creation')
requireText(liveCustomerPreflight, 'market_outbound_attempted: false', 'live quote must stop before market outbound')
requireText(liveCustomerPreflight, 'address_fingerprint', 'live quote evidence must fingerprint address')
rejectText(liveCustomerPreflight, 'GRIDEX_E2E_CUSTOMER_PERSON_NUMBER', 'quote preflight must not load person number')
rejectText(liveCustomerPreflight, 'GRIDEX_E2E_CUSTOMER_EMAIL', 'quote preflight must not load customer email')
rejectText(liveCustomerPreflight, 'GRIDEX_E2E_CUSTOMER_PHONE', 'quote preflight must not load customer phone')

requireText(evidence, "createHash('sha256')", 'evidence fingerprint implementation')
requireText(evidence, "mode: 0o600", 'local evidence file permissions')

const forbiddenLiveContractSecrets = [
  'GRIDEX_E2E_CUSTOMER_NAME',
  'GRIDEX_E2E_CUSTOMER_EMAIL',
  'GRIDEX_E2E_CUSTOMER_PHONE',
  'GRIDEX_E2E_CUSTOMER_PERSON_NUMBER',
  'GRIDEX_E2E_CUSTOMER_FACILITY_ID',
  'GRIDEX_E2E_CUSTOMER_PORTAL_PASSWORD',
]
for (const secret of forbiddenLiveContractSecrets) {
  rejectText(workflow, secret, 'real-contract/customer identity secrets must stay outside quote-preflight workflow until final live submission mode exists')
}

console.log('Gridex production certification E2E safety regression passed.')
