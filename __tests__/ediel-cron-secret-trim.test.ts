// JOBS-08: the Ediel inbound-mail and actor-readiness crons compare the cron
// secret the same way as every other scheduled route (lib/automation/
// scheduledAuth.ts, lib/analytics/cron.ts): surrounding whitespace in the
// configured value or the presented token is not part of the secret. Before,
// presence was checked trimmed but the comparison was raw, so a value stored
// with a trailing newline made the job fail with 401 silently.
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ apply: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: vi.fn() }))
vi.mock('@/lib/ediel/operations/actorAutoReadiness', () => ({ applyActorAutoSendReadiness: io.apply }))

import { POST as inboundCron } from '@/app/api/internal/inbound-mail/cron/route'
import { POST as actorReadinessCron } from '@/app/api/cron/ediel/actor-readiness/route'

const SECRET_ENV = ['EDIEL_INBOUND_CRON_SECRET', 'EDIEL_ACTOR_READINESS_CRON_SECRET', 'CRON_SECRET'] as const
const saved = Object.fromEntries(SECRET_ENV.map(name => [name, process.env[name]]))

function request(path: string, headers: Record<string, string>) {
  return new NextRequest(new URL(path, 'https://ops.example.test'), { method: 'POST', headers })
}

// The inbound route answers 400 for a missing environment only after authorization.
const inbound = (headers: Record<string, string>) => inboundCron(request('/api/internal/inbound-mail/cron', headers))
const readiness = (headers: Record<string, string>) => actorReadinessCron(request('/api/cron/ediel/actor-readiness?mode=apply', headers))

beforeEach(() => {
  for (const name of SECRET_ENV) delete process.env[name]
  io.apply.mockReset().mockResolvedValue({ ok: true, run_id: 'ba14a349-c964-4696-9aa4-c688bcf2d594', applied: 0 })
})
afterEach(() => {
  for (const name of SECRET_ENV) {
    if (saved[name] === undefined) delete process.env[name]
    else process.env[name] = saved[name]
  }
})

it('holds an authorized readiness run that lacks its persisted run id', async () => {
  process.env.EDIEL_ACTOR_READINESS_CRON_SECRET = 'synthetic-cron-secret'
  io.apply.mockResolvedValueOnce({ ok: true, applied: 0 })
  const response = await readiness({ authorization: 'Bearer synthetic-cron-secret' })
  expect(io.apply).toHaveBeenCalledOnce()
  expect(response.status).toBe(503)
  expect(await response.json()).toMatchObject({ ok: false, code: 'actor_readiness_incomplete' })
})

describe.each([
  ['inbound-mail cron', 'EDIEL_INBOUND_CRON_SECRET', inbound, 400],
  ['actor-readiness cron', 'EDIEL_ACTOR_READINESS_CRON_SECRET', readiness, 200],
  ['inbound-mail cron (scheduler secret)', 'CRON_SECRET', inbound, 400],
  ['actor-readiness cron (scheduler secret)', 'CRON_SECRET', readiness, 200],
] as const)('%s', (_name, env, call, authorizedStatus) => {
  it.each([
    ['trailing newline in the configured value', 'synthetic-cron-secret\n', { authorization: 'Bearer synthetic-cron-secret' }],
    ['surrounding spaces in the configured value', '  synthetic-cron-secret  ', { 'x-cron-secret': 'synthetic-cron-secret' }],
    ['exact value', 'synthetic-cron-secret', { authorization: 'Bearer synthetic-cron-secret' }],
    ['padded presented header', 'synthetic-cron-secret', { 'x-cron-secret': ' synthetic-cron-secret ' }],
  ])('accepts the secret with %s', async (_kind, configured, headers) => {
    process.env[env] = configured
    const response = await call(headers)
    expect(response.status).toBe(authorizedStatus)
  })

  it.each([
    ['a different secret', 'synthetic-cron-secret', { authorization: 'Bearer synthetic-cron-secreT' }],
    ['a prefix of the secret', 'synthetic-cron-secret', { authorization: 'Bearer synthetic-cron' }],
    ['an empty bearer', 'synthetic-cron-secret', { authorization: 'Bearer    ' }],
    ['a whitespace-only configured value', ' \n ', { authorization: 'Bearer  ' }],
    ['no presented secret', 'synthetic-cron-secret', {}],
  ])('refuses %s', async (_kind, configured, headers) => {
    process.env[env] = configured
    const response = await call(headers as Record<string, string>)
    expect(response.status).toBe(401)
    expect(io.apply).not.toHaveBeenCalled()
  })
})
