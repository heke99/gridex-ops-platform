import { describe, expect, it, vi } from 'vitest'
import { assertDraftFreeze, validA4Receipt, validDraftFreeze } from '../scripts/lib/staging-draft-safety.mjs'

const sha = 'a'.repeat(40)
const run = '123456'
const projectRef = 'x'.repeat(20)
const project = 'https://' + projectRef + '.supabase.co'
const env = {
  GRIDEX_C1_TARGET: 'staging', GRIDEX_E2E_TARGET: 'staging', GRIDEX_E2E_CONFIRM_STAGING: 'YES',
  GRIDEX_E2E_ALLOW_MUTATION: 'YES', GRIDEX_E2E_ALLOW_OUTBOUND: 'NO',
  GRIDEX_E2E_STAGING_PROJECT_REF: projectRef, GRIDEX_E2E_SUPABASE_URL: project,
  GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY: 'synthetic', GRIDEX_E2E_ACTOR_USER_ID: '12345678-1000-4011-8123-012345678901',
}
const channels = ['customer_email', 'manual_email', 'ediel', 'invoice_export', 'webhook']
const locked = [{ globally_frozen: false, frozen_channels: channels }]
const receipt = {
  sha, attempt: 1, run, month: '2026-11', complete: true, cleaned: true, phase: 'done',
  z03: 'render_only', z04: 'synthetic_validation_only', synthetic: true, monthlyRestore: 'disabled',
  outboxesVerifiedEmpty: true, drafts: 1, archivedWithHistory: true, requiresLeaseExpiryCheck: true,
  ok: true, refused: 0, internalOnly: true, switchPersisted: false, externalCounterpartyTested: false,
}
const encoded = (data: unknown) => JSON.stringify(data) + '\n'

describe('A4 isolation and evidence', () => {
  it('requires an unambiguous freeze and refuses malformed state', () => {
    expect(validDraftFreeze(locked)).toBe(true)
    expect(validDraftFreeze([{ globally_frozen: true, frozen_channels: [] }])).toBe(true)
    for (const missing of channels) {
      expect(validDraftFreeze([{ globally_frozen: false, frozen_channels: channels.filter(c => c !== missing) }])).toBe(false)
    }
    for (const state of [null, [], [...locked, ...locked], [{ frozen_channels: channels }],
      [{ globally_frozen: 'false', frozen_channels: channels }], [{ globally_frozen: true, frozen_channels: null }],
      [{ globally_frozen: true, frozen_channels: ['unknown'] }],
      [{ globally_frozen: false, frozen_channels: channels.slice(0, 2) }],
      [{ globally_frozen: false, frozen_channels: [channels[0]] }]]) {
      expect(validDraftFreeze(state)).toBe(false)
    }
  })
  it('reads again and blocks when the freeze changes', async () => {
    const read = vi.fn().mockResolvedValueOnce({ status: 200, json: async () => locked })
      .mockResolvedValueOnce({ status: 200, json: async () => [{ globally_frozen: false, frozen_channels: [] }] })
    await assertDraftFreeze(env, project, read)
    await expect(assertDraftFreeze(env, project, read)).rejects.toThrow('A4_STAGING_MAIL_MUST_BE_ISOLATED')
    expect(read).toHaveBeenCalledTimes(2)
    expect(read.mock.calls[0][1]).toMatchObject({ method: 'GET', cache: 'no-store', redirect: 'error' })
  })
  it('refuses changed project or transport settings before any lookup', async () => {
    const read = vi.fn()
    for (const change of [{ SMTP_HOST: 'mail.invalid' }, { GRIDEX_E2E_ALLOW_OUTBOUND: 'YES' },
      { GRIDEX_E2E_SUPABASE_URL: 'https://other.invalid' }, { GRIDEX_E2E_TARGET: 'local' }]) {
      await expect(assertDraftFreeze({ ...env, ...change }, project, read)).rejects.toThrow('A4_STAGING_REQUIRED')
    }
    expect(read).not.toHaveBeenCalled()
  })
  it('accepts only the complete receipt from the reviewed attempt', () => {
    const text = encoded(receipt)
    expect(validA4Receipt(text, sha, run)).toBe(true)
    expect(validA4Receipt(text, sha, '222')).toBe(false)
    expect(validA4Receipt(text, 'b'.repeat(40), run)).toBe(false)
    for (const field of Object.keys(receipt)) {
      const row: Record<string, unknown> = { ...receipt }
      delete row[field]
      expect(validA4Receipt(encoded(row), sha, run)).toBe(false)
      row[field] = 'invalid'
      expect(validA4Receipt(encoded(row), sha, run)).toBe(false)
    }
    for (const bad of [text + text, '{"ok":false,' + text.slice(1), encoded({ ...receipt, refused: 1 }),
      encoded({ ...receipt, drafts: 2 }), encoded({ ...receipt, outboxesVerifiedEmpty: false })]) {
      expect(validA4Receipt(bad, sha, run)).toBe(false)
    }
  })
})
