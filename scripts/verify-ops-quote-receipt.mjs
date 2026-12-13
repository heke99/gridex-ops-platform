import { readFileSync } from 'node:fs'
import { verifyOpsQuoteReceipt } from '../e2e/production/helpers/quote-preflight.mjs'

// Supply one independently collected, minimal OPS issuance projection on stdin.
// No connection to the deployed service and no logging of request metadata.
try {
  const evidence = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  const row = JSON.parse(readFileSync(0, 'utf8'))
  const checks = evidence.checks.filter(check => check.name === 'quote_api_chain')
  const proof = checks[0]?.detail?.verified_quote
  const expected = { companyId: process.env.OPS_EXPECTED_COMPANY_ID, clientId: process.env.OPS_EXPECTED_CLIENT_ID }
  if (evidence.mode !== 'live-customer-preflight' || evidence.status !== 'passed'
    || checks.length !== 1 || checks[0].status !== 'passed'
    || proof?.canonical_source !== 'ops' || proof.pathname !== '/api/checkout/quote'
    || !Number.isInteger(proof.status) || proof.status < 200 || proof.status >= 300
    || !checks[0].detail.observed_calls.some(call => call.pathname === proof.pathname && call.status === proof.status)
    || !verifyOpsQuoteReceipt(proof, row, expected)) throw new Error()
  console.log('OPS quote receipt matched')
} catch {
  console.error('OPS quote receipt missing or inconsistent')
  process.exitCode = 1
}
