// ediel-s4: A-SMTP-FROM
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ rows: [] as Array<{ company_id: string | null; email_address: string | null; is_shared_platform_mailbox?: boolean | null }>, filters: [] as string[] }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      db.filters.push(`table:${table}`)
      const chain = {
        select: (fields: string) => { db.filters.push('select:' + fields); return chain },
        eq: (column: string, value: unknown) => { db.filters.push(`${column}=${String(value)}`); return chain },
        or: (expr: string) => { db.filters.push(`or:${expr}`); return Promise.resolve({ data: db.rows, error: null }) },
      }
      return chain
    },
  },
}))

import { chooseEdielSmtpFrom, resolveEdielSmtpFrom, restrictSmtpFromToAuthenticatedSender } from '@/lib/ediel/transport/smtpFromMailbox'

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
    expect(restrictSmtpFromToAuthenticatedSender(mailbox, 'global@gridex.se', ' Ediel-A@example.se ')).toEqual(mailbox)
    expect(restrictSmtpFromToAuthenticatedSender(mailbox, 'global@gridex.se', 'global@gridex.se')).toEqual({ from: 'global@gridex.se', source: 'configured_default' })
    expect(restrictSmtpFromToAuthenticatedSender({ from: 'shared@x.se', source: 'shared_mailbox' }, 'global@gridex.se', 'other@x.se')).toEqual({ from: 'global@gridex.se', source: 'configured_default' })
    // Without a known authenticated sender the decision is unchanged.
    expect(restrictSmtpFromToAuthenticatedSender(mailbox, 'global@gridex.se', null)).toEqual(mailbox)
    db.rows = [{ company_id: 'company-a', email_address: 'ediel-a@example.se' }]
    await expect(resolveEdielSmtpFrom(message, 'global@gridex.se', 'global@gridex.se')).resolves.toEqual({ from: 'global@gridex.se', source: 'configured_default' })
    await expect(resolveEdielSmtpFrom(message, 'global@gridex.se', 'ediel-a@example.se')).resolves.toEqual({ from: 'ediel-a@example.se', source: 'message_mailbox' })
  })
})
