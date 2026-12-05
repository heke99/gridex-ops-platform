// Synthetic in-process PostgREST double for scripts/gridex-tenant-runtime-e2e.mjs.
// Mirrors the canonical lifecycle matrix, the readiness gate on `active`, the
// paused-tenant write guard and command idempotency. No network is used.
import fs from 'node:fs'

if (process.argv[1]?.endsWith('gridex-contract-staging-roundtrip.mjs')) {
  console.log('fake contract roundtrip ok')
  process.exit(0)
}

const mode = process.env.FAKE_READINESS_MODE || 'fresh'
const log = process.env.FAKE_CALL_LOG
const companies = new Map()
const commands = new Map()
let seq = 0
const allowed = {
  onboarding: ['active', 'paused', 'suspended', 'archived', 'pending_deletion', 'closed', 'deleted_test_only'],
  active: ['paused', 'suspended', 'archived', 'pending_deletion', 'closed'],
  paused: ['active', 'suspended', 'archived', 'pending_deletion', 'closed'],
  pending_deletion: ['closed', 'deleted_test_only'],
  closed: [],
  deleted_test_only: [],
}
const blockers = [
  { code: 'tenant_missing_admin', message: 'Aktiv bolagsadministratör saknas.' },
  { code: 'tenant_missing_required_scopes', message: 'scopes' },
  { code: 'tenant_missing_contract_channel', message: 'channel' },
  { code: 'tenant_website_not_ready', message: 'website' },
  { code: 'tenant_applications_not_ready', message: 'applications' },
  { code: 'tenant_legal_profile_not_ready', message: 'legal' },
  { code: 'tenant_ediel_go_live_not_ready', message: 'ediel', details: ['Canonical Ediel-evidens är inte komplett (PRODAT 0/6, UTILTS 0/5)'] },
]
const json = (status, body) => new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input))
  const body = init.body ? JSON.parse(init.body) : null
  if (log) fs.appendFileSync(log, `${JSON.stringify({ path: url.pathname, body })}\n`)
  if (init.method === 'GET' && url.pathname === '/rest/v1/companies') {
    const row = companies.get(url.searchParams.get('id').replace(/^eq\./, ''))
    return json(200, row ? [{ ...row }] : [])
  }
  const name = url.pathname.replace('/rest/v1/rpc/', '')
  if (name === 'canonical_provision_company') {
    const key = body.p_command.idempotency_key
    if (!commands.has(key)) {
      const id = `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`
      companies.set(id, { id, name: body.p_command.name, slug: body.p_command.slug, status: 'onboarding', lifecycle_state_version: 0 })
      commands.set(key, { company_id: id })
    }
    return json(200, commands.get(key))
  }
  if (name === 'canonical_create_tenant_invitation') {
    const c = body.p_command
    if (companies.get(c.company_id)?.status !== 'onboarding' && companies.get(c.company_id)?.status !== 'active') {
      return json(403, { code: 'tenant_operation_blocked' })
    }
    if (!commands.has(c.idempotency_key)) commands.set(c.idempotency_key, { invitation_id: `inv-${++seq}` })
    return json(200, commands.get(c.idempotency_key))
  }
  if (name === 'canonical_transition_tenant_lifecycle') {
    const row = companies.get(body.p_company_id)
    if (body.p_target_status === 'active' && (mode === 'fresh' || row.status === 'closed')) {
      return json(200, { changed: false, code: 'tenant_not_operationally_ready', blocking_reasons: blockers, readiness: { ready: false } })
    }
    if (row.lifecycle_state_version !== body.p_expected_state_version) return json(409, { code: 'stale' })
    if (!allowed[row.status]?.includes(body.p_target_status)) {
      return json(400, { message: `invalid_tenant_lifecycle_transition:${row.status}->${body.p_target_status}` })
    }
    row.status = body.p_target_status
    row.lifecycle_state_version += 1
    return json(200, { ok: true, changed: true, status: row.status })
  }
  return json(404, { message: `unexpected ${name}` })
}
