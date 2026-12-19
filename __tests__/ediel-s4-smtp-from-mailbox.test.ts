// ediel-s4: A-SMTP-FROM
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Registration = {
  company_id: string | null
  email_address: string
  is_shared_platform_mailbox: boolean
  environment: 'test' | 'production'
  is_active: boolean
}

const db = vi.hoisted(() => ({
  rows: [] as Array<{ company_id: string | null; email_address: string | null; is_shared_platform_mailbox?: boolean | null }>,
  registrations: null as Registration[] | null,
  filters: [] as string[],
}))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      db.filters.push(`table:${table}`)
      let projection: string[] = []
      const filters: Array<(row: Registration) => boolean> = []
      const chain = {
        select: (fields: string) => {
          db.filters.push('select:' + fields)
          projection = fields.split(',').map(field => field.trim())
          return chain
        },
        eq: (column: string, value: unknown) => {
          db.filters.push(`${column}=${String(value)}`)
          if (column !== 'environment' && column !== 'is_active') throw new Error('unexpected mailbox column')
          filters.push(row => row[column] === value)
          return chain
        },
        or: async (expr: string) => {
          db.filters.push(`or:${expr}`)
          // Existing cases exercise the second in-memory check with unfiltered rows.
          if (!db.registrations) return { data: db.rows, error: null }
          const match = /^company_id\.eq\.([^,]+),(.+)$/.exec(expr)
          if (table !== 'ediel_mailboxes' || !match) throw new Error('unexpected mailbox scope')
          const shared = match[2] === 'and(company_id.is.null,is_shared_platform_mailbox.eq.true)'
          if (!shared && match[2] !== 'company_id.is.null') throw new Error('unexpected sharing clause')
          const data = db.registrations
            .filter(row => filters.every(filter => filter(row)))
            .filter(row => row.company_id === match[1] ||
              (row.company_id === null && (!shared || row.is_shared_platform_mailbox)))
            .map(row => Object.fromEntries(Object.entries(row).filter(([field]) => projection.includes(field))))
          return { data, error: null }
        },
      }
      return chain
    },
  },
}))

import { chooseEdielSmtpFrom, resolveEdielSmtpFrom, mailboxRelayPolicy, selectRelaySender } from '@/lib/ediel/transport/smtpFromMailbox'

const message = { company_id: 'company-a', environment: 'test', sender_email: 'Ediel-A@Example.se' }

describe('A-SMTP-FROM: From is the mailbox address', () => {
  beforeEach(() => { db.rows = []; db.filters = [] })

  it('uses the registered mailbox the original was delivered to, not the global sender', () => {
    const decision = chooseEdielSmtpFrom(message, [
      { company_id: 'company-a', email_address: 'ediel-a@example.se' },
      { company_id: 'company-a', email_address: 'other-a@example.se' },
    ], 'global@gridex.se')
    expect(decision).toEqual({ from: 'ediel-a@example.se', source: 'message_mailbox' })
  })

  it('never uses another company mailbox even when the address matches', () => {
    const decision = chooseEdielSmtpFrom(message, [{ company_id: 'company-b', email_address: 'ediel-a@example.se' }], 'global@gridex.se')
    expect(decision).toEqual({ from: 'global@gridex.se', source: 'configured_default' })
  })

  it('falls back to the single company or shared mailbox for messages without a sender mailbox', () => {
    expect(chooseEdielSmtpFrom({ ...message, sender_email: null }, [{ company_id: 'company-a', email_address: 'a@x.se' }], 'g@x.se'))
      .toEqual({ from: 'a@x.se', source: 'company_mailbox' })
    expect(chooseEdielSmtpFrom({ ...message, sender_email: null }, [{ company_id: null, email_address: 'shared@x.se', is_shared_platform_mailbox: true }], 'g@x.se'))
      .toEqual({ from: 'shared@x.se', source: 'shared_mailbox' })
    expect(chooseEdielSmtpFrom({ ...message, sender_email: null }, [{ company_id: 'company-a', email_address: 'a@x.se' }, { company_id: 'company-a', email_address: 'b@x.se' }], 'g@x.se'))
      .toEqual({ from: 'g@x.se', source: 'configured_default' })
  })

  it('reads only active mailboxes of the message company/shared scope and environment', async () => {
    db.rows = [{ company_id: 'company-a', email_address: 'ediel-a@example.se' }]
    await expect(resolveEdielSmtpFrom(message, 'global@gridex.se')).resolves.toEqual({ from: 'ediel-a@example.se', source: 'message_mailbox' })
    expect(db.filters).toEqual(['table:ediel_mailboxes', 'select:company_id,email_address,is_shared_platform_mailbox', 'environment=test', 'is_active=true', 'or:company_id.eq.company-a,and(company_id.is.null,is_shared_platform_mailbox.eq.true)'])
  })

  it.each([false, null, undefined])('rejects an unowned mailbox without explicit sharing (%s)', async flag => {
    db.rows = [{ company_id: null, email_address: 'ediel-a@example.se', is_shared_platform_mailbox: flag }]
    for (const sender_email of [message.sender_email, null]) {
      await expect(resolveEdielSmtpFrom({ ...message, sender_email }, 'global@gridex.se', 'ediel-a@example.se'))
        .resolves.toEqual({ from: 'global@gridex.se', source: 'configured_default' })
    }
  })

  it('selects only the explicitly shared registration and never a foreign company even if flagged', async () => {
    db.rows = [
      { company_id: 'company-b', email_address: 'ediel-a@example.se', is_shared_platform_mailbox: true },
      { company_id: null, email_address: 'ediel-a@example.se', is_shared_platform_mailbox: false },
      { company_id: null, email_address: 'shared@x.se', is_shared_platform_mailbox: true },
    ]
    await expect(resolveEdielSmtpFrom(message, 'global@gridex.se', 'shared@x.se'))
      .resolves.toEqual({ from: 'shared@x.se', source: 'shared_mailbox' })
  })

  it('uses a mailbox address only when the SMTP account authenticates as it; a relay refuses any other MAIL FROM', async () => {
    const mailbox = { from: 'ediel-a@example.se', source: 'message_mailbox' as const }
    expect(selectRelaySender(mailbox, 'global@gridex.se', mailboxRelayPolicy(' Ediel-A@example.se '))).toEqual(mailbox)
    expect(selectRelaySender(mailbox, 'global@gridex.se', mailboxRelayPolicy('global@gridex.se'))).toEqual({ from: 'global@gridex.se', source: 'configured_default' })
    expect(selectRelaySender({ from: 'shared@x.se', source: 'shared_mailbox' }, 'global@gridex.se', mailboxRelayPolicy('other@x.se'))).toEqual({ from: 'global@gridex.se', source: 'configured_default' })
    // Without a known authenticated sender the decision is unchanged.
    expect(selectRelaySender(mailbox, 'global@gridex.se', mailboxRelayPolicy(null))).toEqual(mailbox)
    db.rows = [{ company_id: 'company-a', email_address: 'ediel-a@example.se' }]
    await expect(resolveEdielSmtpFrom(message, 'global@gridex.se', 'global@gridex.se')).resolves.toEqual({ from: 'global@gridex.se', source: 'configured_default' })
    await expect(resolveEdielSmtpFrom(message, 'global@gridex.se', 'ediel-a@example.se')).resolves.toEqual({ from: 'ediel-a@example.se', source: 'message_mailbox' })
  })
})

describe('A-SMTP-FROM: combined registration, company and environment filters', () => {
  const tenant = 'company-a'
  const own = 'own@example.invalid'
  const shared = 'platform@example.invalid'
  const fallback = { from: 'relay@example.invalid', source: 'configured_default' }
  const mailbox = (changes: Partial<Registration> = {}): Registration => ({
    environment: 'test', is_active: true, company_id: tenant,
    email_address: own, is_shared_platform_mailbox: false, ...changes,
  })
  const common = (changes: Partial<Registration> = {}) => mailbox({
    company_id: null, email_address: shared, is_shared_platform_mailbox: true, ...changes,
  })
  const resolve = (requested: string | null, authenticated: string, environment = 'test') =>
    resolveEdielSmtpFrom({ company_id: tenant, environment, sender_email: requested }, fallback.from, authenticated)

  beforeEach(() => {
    db.filters = []
    db.registrations = []
  })
  afterEach(() => { db.registrations = null })

  it.each([
    { reason: 'inactive', row: common({ is_active: false }) },
    { reason: 'different environment', row: common({ environment: 'production' }) },
    { reason: 'public flag absent', row: common({ is_shared_platform_mailbox: false }) },
    { reason: 'foreign company even if flagged', row: common({ company_id: 'company-b' }) },
    { reason: 'inactive own registration', row: mailbox({ email_address: shared, is_active: false }) },
  ])('does not select a requested or sole address when $reason', async ({ row }) => {
    db.registrations = [row]
    await expect(resolve(shared, shared)).resolves.toEqual(fallback)
    await expect(resolve(null, shared)).resolves.toEqual(fallback)
  })

  it('selects only the valid platform address in a mixed inventory regardless of order', async () => {
    const rows = [
      mailbox({ is_active: false }),
      mailbox({ company_id: 'company-b' }),
      mailbox({ environment: 'production' }),
      common({ email_address: 'unshared@example.invalid', is_shared_platform_mailbox: false }),
      common(),
    ]
    for (const inventory of [rows, [...rows].reverse()]) {
      db.registrations = inventory
      await expect(resolve(null, shared)).resolves.toEqual({ from: shared, source: 'shared_mailbox' })
      await expect(resolve(shared, shared)).resolves.toEqual({ from: shared, source: 'message_mailbox' })
      await expect(resolve(null, own, 'production')).resolves.toEqual({ from: own, source: 'company_mailbox' })
    }
  })

  it('respects the requested registration, ordinary company precedence and SMTP sender binding', async () => {
    db.registrations = [common(), mailbox()]
    await expect(resolve(null, own)).resolves.toEqual({ from: own, source: 'company_mailbox' })
    await expect(resolve(shared, shared)).resolves.toEqual({ from: shared, source: 'message_mailbox' })
    await expect(resolve(shared, own)).resolves.toEqual(fallback)
  })

  it('chooses no arbitrary ordinary sender when several distinct addresses compete', async () => {
    db.registrations = [common(), common({ email_address: 'other-platform@example.invalid' })]
    await expect(resolve(null, shared)).resolves.toEqual(fallback)
    db.registrations = [mailbox(), mailbox({ email_address: 'other-company-a@example.invalid' }), common()]
    await expect(resolve(null, own)).resolves.toEqual(fallback)
    await expect(resolve(own, own)).resolves.toEqual({ from: own, source: 'message_mailbox' })
  })
})

it('projects only the sender address and its source across the relay check', () => {
  const selected = { from: 'sender@example.se', source: 'company_mailbox' as const }
  const extended = { ...selected, accountMetadata: 'synthetic-only' }
  for (const user of [null, 'sender@example.se']) {
    expect(selectRelaySender(extended, 'fallback@example.se', mailboxRelayPolicy(user))).toStrictEqual(selected)
  }
  expect(selectRelaySender(extended, 'fallback@example.se', mailboxRelayPolicy('other@example.se')))
    .toStrictEqual({ from: 'fallback@example.se', source: 'configured_default' })
})

it('uses only the configured address for a default decision even if the relay matches a stale address', () => {
  const stale = { from: 'old@example.se', source: 'configured_default' as const }
  for (const account of [null, stale.from, 'other@example.se']) {
    expect(selectRelaySender(stale, 'current@example.se', mailboxRelayPolicy(account)))
      .toStrictEqual({ from: 'current@example.se', source: 'configured_default' })
  }
})
