// T 24.A r7 §3.1, §5.4.4. Manual send must requalify the same ACK profile as the queue.
import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { validateEdielSendContext } from '@/lib/ediel/sendContextConsistency'
import { evaluateEdielRouteContract } from '@/lib/ediel/outbox/routeContract'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ certificates: [] as Row[], profiles: [] as Row[], runs: [] as Row[] }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const predicates: Array<(row: Row) => boolean> = []
      let limit = Infinity
      const query = {
        select: () => query,
        eq(key: string, value: unknown) {
          predicates.push((row) => row[key] === value)
          return query
        },
        is(key: string, value: null) { return query.eq(key, value) },
        or(expression: string) {
          const conditions = expression.split(',').map((part) => part.split('.'))
          predicates.push((row) =>
            conditions.some(([key, op, value]) =>
              op === 'is' ? row[key] === null : op === 'eq' && String(row[key]) === value,
            ),
          )
          return query
        },
        limit(n: number) {
          limit = n
          return query
        },
        order: async () => ({ data: db.runs.map((run) => ({ test_run_id: run.id })), error: null }),
        in: async () => ({ data: db.runs, error: null }),
        async maybeSingle() {
          const source =
            table === 'ediel_certificates' ? db.certificates :
            table === 'ediel_route_profiles'
              ? db.profiles
              : db.profiles.map((row) => ({
                  ...row,
                  route_profile_id: row.id,
                  communication_route_active: true,
                  target_email: row.smtp_to,
                }))
          const rows = source.filter((row) => predicates.every((f) => f(row))).slice(0, limit)
          if (rows.length > 1) return { data: null, error: Object.assign(new Error('ambiguous profiles'), { code: 'PGRST116' }) }
          return { data: rows[0] ?? null, error: null }
        },
      }
      return query
    },
  },
}))

const profile = {
  direction: 'outbound',
  valid_from: null,
  valid_to: null,
  id: 'bound',
  communication_route_id: 'route',
  company_id: 'tenant',
  environment: 'production',
  message_family: 'APERAK',
  business_code: 'APERAK',
  application_reference: '23-DDQ-PRODAT',
  sender_ediel_id: 'ORG',
  receiver_ediel_id: 'PEER',
  message_standard: 'edifact',
  payload_format: 'edifact',
  mailbox: 'receipt@example.invalid',
  smtp_to: 'peer@example.invalid',
  is_active: true,
  is_enabled: true,
  tls_required: true,
  transport_security_mode: 'unencrypted',
  encryption_mode: 'none',
}
const message = {
  ...profile,
  direction: 'outbound',
  id: 'ack',
  route_profile_id: profile.id,
  message_code: profile.business_code,
  receiver_email: profile.smtp_to,
  sender_email: profile.mailbox,
} as unknown as EdielMessageRow

beforeEach(() => {
  db.runs = []
  db.profiles = [profile]
})

it.each([
  { is_active: false },
  { direction: 'inbound' },
  { is_enabled: false },
  { company_id: 'other' },
  { environment: 'test' },
  { message_family: 'CONTRL' },
  { application_reference: '23-DGI-PRODAT' },
])('ignores a preceding unrelated or inactive profile %j for manual MIME selection', async (delta) => {
  db.profiles.unshift({ ...profile, ...delta, id: 'wrong', transport_security_mode: 'needs_verification' })
  await expect(validateEdielSendContext({ message })).resolves.toMatchObject({
    ok: true,
    routeProfileId: 'bound',
    resolvedSmtpMimeMode: 'ediel-singlepart-base64',
  })
})

it('rejects a second eligible profile even if the first matches the saved ID', async () => {
  db.profiles.push({ ...profile, id: 'new', business_code: null })
  await expect(validateEdielSendContext({ message })).rejects.toThrow('ambiguous profiles')
})

it('cannot replace a stale bound profile with the first route or linked run', async () => {
  db.runs = [{ id: 'some-run', company_id: 'tenant', route_profile_id: 'bound' }]
  await expect(validateEdielSendContext({ message: { ...message, route_profile_id: 'stale' } })).rejects.toThrow(
    'ediel_ack_route_profile_scope_mismatch',
  )
})

it('retains the TLS requirement for production replies', async () => {
  db.profiles = [{ ...profile, tls_required: false }]
  expect((await validateEdielSendContext({ message })).blockingIssues).toContainEqual(
    expect.objectContaining({ code: 'production_ack_plaintext_requires_tls' }),
  )
})

it('still blocks a linked run that contradicts the qualified profile', async () => {
  db.runs = [{ id: 'some-run', company_id: 'tenant', route_profile_id: 'different' }]
  expect((await validateEdielSendContext({ message })).blockingIssues).toContainEqual(
    expect.objectContaining({ code: 'route_profile_mismatch' }),
  )
})

it.each([
  { receiver_email: 'other@example.invalid' },
  { sender_ediel_id: 'OTHER' },
  { receiver_ediel_id: 'OTHER' },
  { receiver_sub_address: 'OTHER' },
])('blocks a changed bound reply destination or technical identity %j', async delta => {
  await expect(validateEdielSendContext({ message: { ...message, ...delta } }))
    .rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
})

it('rejects a changed original return address even when the profile ID still matches', async () => {
  await expect(validateEdielSendContext({ message: { ...message, sender_email: 'other@example.invalid' } }))
    .rejects.toThrow('ediel_original_mailbox_smtp_custody_required')
})

it('rejects a competing legacy profile regardless of ordering', async () => {
  db.profiles.unshift({ ...profile, id: 'legacy', is_active: null, message_family: null, business_code: null })
  await expect(validateEdielSendContext({ message })).rejects.toThrow('ambiguous profiles')
})

it('requalifies a queued response despite unrelated profiles on the same route', async () => {
  db.profiles.unshift({ ...profile, id: 'other', message_family: 'CONTRL' })
  await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ ok: true, receiverEmail: profile.smtp_to })
})

it('blocks competing outbox profiles even with a matching saved ID', async () => {
  db.profiles.push({ ...profile, id: 'new', business_code: null })
  await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ ok: false, blocker: 'ediel_route_profile_ambiguous' })
})

it('retains the original mailbox requirement at outbox evaluation', async () => {
  await expect(evaluateEdielRouteContract({ ...message, sender_email: 'other@example.invalid' }))
    .resolves.toMatchObject({ ok: false, blocker: 'ediel_original_mailbox_smtp_custody_required' })
})

it('accepts ERR as the wire code for a queued UTILTS_ERR profile', async () => {
  db.profiles = [{ ...profile, message_family: 'UTILTS_ERR', business_code: 'UTILTS_ERR' }]
  await expect(evaluateEdielRouteContract({ ...message, message_family: 'UTILTS_ERR', message_code: 'ERR' }))
    .resolves.toMatchObject({ ok: true })
})

const tenant = '11111111-1111-4111-8111-111111111111'
it.each([
  [tenant, 'company', true],
  ['22222222-2222-4222-8222-222222222222', 'company', false],
  ['22222222-2222-4222-8222-222222222222', 'platform_shared', false],
  [null, 'company', false],
  [null, 'platform_shared', true],
] as const)('checks the receiver certificate owner %s and scope %s', async (owner, scope, allowed) => {
  db.profiles = [{ ...profile, company_id: tenant, receiver_certificate_id: 'cert', certificate_required: true }]
  db.certificates = [{ id: 'cert', company_id: owner, scope, environment: 'production',
    status: 'active', usage: 'outbound_recipient', purpose: 'encryption', owner_ediel_id: 'PEER', fingerprint_sha256: 'synthetic' }]
  const result = await evaluateEdielRouteContract({ ...message, company_id: tenant })
  expect(result).toMatchObject(allowed
    ? { ok: true, certificateFingerprint: 'synthetic' }
    : { ok: false, blocker: 'receiver_certificate_not_found', certificateFingerprint: null })
})
