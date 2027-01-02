import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveEffectiveMailboxForPolling, type EdielMailboxRow, resolveMailboxPasswordFromSecretReference, listConfiguredEdielMailboxes, markMailboxPollStarted } from '@/lib/inbound-mail/edielMailboxPoller.part-1'

const { fetch } = vi.hoisted(() => ({ fetch: vi.fn<typeof globalThis.fetch>() }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://synthetic.example.invalid', 'fixture-key', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch },
    }),
  }
})

const mailboxId = '00000000-0000-4000-8000-000000000021'
const now = '2026-11-19T18:00:00.000Z'
// Steg 4: the lease is EDIEL_INBOUND_MAILBOX_LEASE_SECONDS (default 120 s) and a heartbeat keeps it alive.
const cutoff = '2026-11-19T17:58:00.000Z'
const databaseError = { code: '42501', message: 'permission denied', details: null, hint: null }

function patchReceipt(init?: RequestInit) {
  const { locked_at, locked_by } = JSON.parse(String(init?.body)) as {
    locked_at: string
    locked_by: string
  }
  return { id: mailboxId, locked_at, locked_by }
}

function params(input: RequestInfo | URL) {
  const url = new URL(input instanceof Request ? input.url : String(input))
  expect(url.origin).toBe('https://synthetic.example.invalid')
  expect(url.pathname).toBe('/rest/v1/ediel_mailboxes')
  return url.searchParams
}

beforeEach(() => {
  fetch.mockReset()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
  vi.stubEnv('EDIEL_INBOUND_MAILBOX_LEASE_SECONDS', '120')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('conditional mailbox poll claim representation', () => {
  it('binds a forced poll to the selected tenant and version, then reads the new lease without leaking credentials', async () => {
    const selected = {
      mailbox_name: 'unit', smtp_host: null, smtp_port: null, poll_interval_minutes: 5,
      last_polled_at: null, last_successful_poll_at: null, last_error: null,
      locked_at: null, locked_by: null, created_at: cutoff,
      id: mailboxId, company_id: 'company', environment: 'test', is_active: true,
      is_shared_platform_mailbox: false, updated_at: cutoff, email_address: 'unit@example.invalid',
      imap_host: 'imap.example.invalid', imap_port: 993, username: 'unit',
      secret_reference: 'env:SYNTHETIC_IMAP_PASS', metadata: { imap_folder: 'INBOX' },
    } satisfies EdielMailboxRow
    fetch.mockImplementationOnce(async () => Response.json([]))
    fetch.mockImplementationOnce(async () => Response.json([{ ...selected, updated_at: now, ...patchReceipt(fetch.mock.calls[0][1]) }]))
    const receipt = await markMailboxPollStarted(mailboxId, 'manual', true, false, selected)
    expect(receipt).toMatchObject({ id: mailboxId, locked_at: now })
    const [[patch], [read]] = fetch.mock.calls
    expect(Object.fromEntries(params(patch))).toMatchObject({
      is_active: 'eq.true', company_id: 'eq.company', environment: 'eq.test', updated_at: 'eq.' + cutoff,
    })
    expect(params(read).has('updated_at')).toBe(false)
    expect(params(read).get('locked_by')).toBe('eq.' + receipt!.locked_by)
    for (const request of [patch, read]) {
      expect(params(request).toString()).not.toContain('SYNTHETIC_IMAP_PASS')
      expect(params(request).get('select')).toContain('secret_reference')
    }
  })

  it('reads back the exact receipt after a successful PATCH returns an empty representation', async () => {
    fetch.mockImplementationOnce(async () => Response.json([]))
    fetch.mockImplementationOnce(async () => {
      const persisted = patchReceipt(fetch.mock.calls[0][1])
      return Response.json([{ ...persisted, locked_at: '2026-11-19T18:00:00+00:00' }])
    })

    const receipt = await markMailboxPollStarted(mailboxId, 'scheduled')
    expect(receipt).toMatchObject({
      id: mailboxId,
      locked_by: expect.stringMatching(/^scheduled:[0-9a-f-]{36}$/),
      locked_at: '2026-11-19T18:00:00+00:00',
    })
    expect(fetch).toHaveBeenCalledTimes(2)

    const [[patch, patchInit], [read, readInit]] = fetch.mock.calls
    expect(patchInit?.method).toBe('PATCH')
    expect(new Headers(patchInit?.headers).get('prefer')).toBe('return=representation')
    expect(Object.fromEntries(params(patch))).toEqual({
      id: `eq.${mailboxId}`,
      is_active: 'eq.true',
      or: `(locked_at.is.null,and(locked_at.lt.${cutoff},or(lock_heartbeat_at.is.null,lock_heartbeat_at.lt.${cutoff})))`,
      select: 'id,locked_by,locked_at',
    })
    expect(JSON.parse(String(patchInit?.body))).toEqual({
      last_polled_at: now,
      locked_at: now,
      locked_by: receipt?.locked_by,
      lock_heartbeat_at: null,
      updated_at: now,
    })
    expect(readInit?.method).toBe('GET')
    expect(Object.fromEntries(params(read))).toEqual({
      id: `eq.${mailboxId}`,
      locked_by: `eq.${receipt?.locked_by}`,
      locked_at: `eq.${now}`,
      select: 'id,locked_by,locked_at',
    })
  })

  it('recovers only the winning owner from two concurrent empty responses', async () => {
    let winner: ReturnType<typeof patchReceipt> | undefined
    fetch.mockImplementation(async (input, init) => {
      if (init?.method === 'PATCH') {
        winner ??= patchReceipt(init)
        return Response.json([])
      }
      expect(init?.method).toBe('GET')
      const query = params(input)
      const exact = winner && query.get('id') === `eq.${winner.id}` &&
        query.get('locked_by') === `eq.${winner.locked_by}` && query.get('locked_at') === `eq.${winner.locked_at}`
      return Response.json(exact ? [winner] : [])
    })

    const results = await Promise.all([
      markMailboxPollStarted(mailboxId, 'worker'),
      markMailboxPollStarted(mailboxId, 'worker'),
    ])
    expect(results.filter(Boolean)).toEqual([winner])
    expect(results.filter(result => result === null)).toHaveLength(1)
    expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(['PATCH', 'PATCH', 'GET', 'GET'])
    const [first, second] = fetch.mock.calls
    expect(patchReceipt(first[1]).locked_by).not.toBe(patchReceipt(second[1]).locked_by)
  })

  it('keeps a missing receipt when an existing or replaced lease does not match', async () => {
    fetch.mockImplementation(async () => Response.json([]))
    await expect(markMailboxPollStarted(mailboxId, 'scheduled')).resolves.toBeNull()
    expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(['PATCH', 'GET'])
  })

  it('rejects a nonmatching timestamp from the exact receipt read', async () => {
    fetch.mockImplementationOnce(async () => Response.json([]))
    fetch.mockImplementationOnce(async () => Response.json([{
      ...patchReceipt(fetch.mock.calls[0][1]),
      locked_at: '2026-11-19T18:00:01+00:00',
    }]))
    await expect(markMailboxPollStarted(mailboxId, 'scheduled')).rejects.toThrow('mailbox_poll_claim_invalid')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each([false, true])('uses a returned receipt directly (forced %s)', async force => {
    fetch.mockImplementationOnce(async (input, init) => {
      expect(params(input).has('or')).toBe(!force)
      return Response.json([patchReceipt(init)])
    })
    const receipt = await markMailboxPollStarted(mailboxId, 'worker', force)
    expect(receipt).toEqual(patchReceipt(fetch.mock.calls[0][1]))
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not read back a forced attempt with no matching mailbox', async () => {
    fetch.mockImplementationOnce(async () => Response.json([]))
    await expect(markMailboxPollStarted(mailboxId, 'manual', true)).resolves.toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each(['PATCH', 'GET'])('preserves database errors from %s', async method => {
    if (method === 'GET') fetch.mockImplementationOnce(async () => Response.json([]))
    fetch.mockImplementationOnce(async () => Response.json(databaseError, { status: 403 }))
    await expect(markMailboxPollStarted(mailboxId, 'scheduled')).rejects.toEqual(databaseError)
    expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(method === 'PATCH' ? ['PATCH'] : ['PATCH', 'GET'])
  })
})

describe('shared Ediel mailbox bootstrap', () => {
  const email = 'shared@example.invalid'
  const environment = 'production'
  const options = { environment, sharedOnly: true }

  beforeEach(() => {
    vi.stubEnv('GRIDEX_SHARED_EDIEL_PRODUCTION_EMAIL', undefined)
    vi.stubEnv('GRIDEX_SHARED_EDIEL_PRODUCTION_IMAP_EMAIL', undefined)
    vi.stubEnv('GRIDEX_SHARED_EDIEL_PRODUCTION_IMAP_SECRET_REFERENCE', 'env:FIXTURE')
  })

  it('reports absent shared test configuration only after a complete unscoped read', async () => {
    const onTestMailboxAbsent = vi.fn()
    const test = { environment: 'test', sharedOnly: true, onTestMailboxAbsent }
    const empty = () => Response.json([], { headers: { 'Content-Range': '*/0' } })
    for (const change of [{ environment: 'production' }, { companyId: mailboxId }, { mailboxId }, { sharedOnly: false }]) {
      fetch.mockImplementationOnce(async () => empty())
      await expect(listConfiguredEdielMailboxes({ ...test, ...change })).resolves.toEqual([])
    }
    fetch.mockImplementationOnce(async () => Response.json([]))
    await expect(listConfiguredEdielMailboxes(test)).resolves.toEqual([])
    const tenant = { company_id: mailboxId, environment: 'test' }
    fetch.mockImplementationOnce(async () => Response.json([tenant], { headers: { 'Content-Range': '0-0/2' } }))
    await expect(listConfiguredEdielMailboxes(test)).resolves.toEqual([])
    fetch.mockImplementationOnce(async () => Response.json(databaseError, { status: 403 }))
    await expect(listConfiguredEdielMailboxes(test)).rejects.toMatchObject({ code: '42501' })
    expect(onTestMailboxAbsent).not.toHaveBeenCalled()

    fetch.mockImplementationOnce(async () => empty())
    await expect(listConfiguredEdielMailboxes(test)).resolves.toEqual([])
    fetch.mockImplementationOnce(async () => Response.json([tenant], { headers: { 'Content-Range': '0-0/1' } }))
    await expect(listConfiguredEdielMailboxes(test)).resolves.toEqual([])
    expect(onTestMailboxAbsent).toHaveBeenCalledTimes(2)
  })

  it('keeps company accounts independent of shared environment credentials', () => {
    vi.stubEnv('GRIDEX_SHARED_EDIEL_PRODUCTION_IMAP_USERNAME', 'other@example.invalid')
    vi.stubEnv('GRIDEX_SHARED_EDIEL_PRODUCTION_IMAP_PASSWORD', 'unrelated-fixture')
    vi.stubEnv('EDIEL_IMAP_PASS', 'unrelated-fixture')
    vi.stubEnv('EDIEL_MAILBOX_A_PASSWORD', 'bound-fixture')
    for (const id of ['a', 'b']) {
      const row = resolveEffectiveMailboxForPolling({
        id, company_id: id, environment, email_address: id + '@example.invalid',
      } as EdielMailboxRow)
      expect(row.username).toBe(id + '@example.invalid')
      expect(resolveMailboxPasswordFromSecretReference(row)).toBe(id === 'a' ? 'bound-fixture' : null)
    }
  })

  it('binds an existing test mailbox only to its own explicitly matched platform account', async () => {
    const row = { id: mailboxId, company_id: null, environment: 'test', email_address: email,
      is_shared_platform_mailbox: true, username: null, imap_host: null, secret_reference: null } as EdielMailboxRow
    vi.stubEnv('GRIDEX_SHARED_EDIEL_TEST_EMAIL', email)
    vi.stubEnv('GRIDEX_SHARED_EDIEL_TEST_IMAP_HOST', 'imap.example.invalid')
    vi.stubEnv('GRIDEX_SHARED_EDIEL_TEST_IMAP_USERNAME', 'test-login')
    vi.stubEnv('GRIDEX_SHARED_EDIEL_TEST_IMAP_SECRET_REFERENCE', 'env:TEST_BOUND_FIXTURE')
    vi.stubEnv('TEST_BOUND_FIXTURE', 'synthetic')
    const resolved = resolveEffectiveMailboxForPolling(row)
    expect(resolved).toMatchObject({ imap_host: 'imap.example.invalid', username: 'test-login' })
    expect(resolveMailboxPasswordFromSecretReference(resolved)).toBe('synthetic')
    for (const change of [{ company_id: 'a' }, { is_shared_platform_mailbox: false }, { secret_reference: 'env:OTHER_FIXTURE' },
      { email_address: 'different@example.invalid' }, { environment: 'production' }]) {
      expect(resolveEffectiveMailboxForPolling({ ...row, ...change }).imap_host).toBeNull()
    }
    const alias = { ...row, id: 'foreign', environment: 'production', email_address: 'other@example.invalid',
      company_id: 'a', imap_host: 'IMAP.EXAMPLE.INVALID', username: 'test-login', is_active: false }
    fetch.mockImplementationOnce(async () => Response.json([row]))
    fetch.mockImplementationOnce(async () => Response.json([row, alias], { headers: { 'Content-Range': '0-1/2' } }))
    const onTestMailboxAbsent = vi.fn()
    await expect(listConfiguredEdielMailboxes({ ...options, environment: 'test', onTestMailboxAbsent })).resolves.toEqual([])
    expect(onTestMailboxAbsent).not.toHaveBeenCalled()
    fetch.mockImplementationOnce(async () => Response.json([row]))
    fetch.mockImplementationOnce(async () => Response.json([row], { headers: { 'Content-Range': '0-0/1' } }))
    await expect(listConfiguredEdielMailboxes({ ...options, environment: 'test' })).resolves.toEqual([row])
  })

  // r4456: 24.10b
  it('ändrar inget i hämtningen när bara värden och servernamnen för mejläkthet är satta', () => {
    const bare = { id: mailboxId, company_id: null, environment, email_address: email, is_shared_platform_mailbox: true,
      imap_host: null, username: null, secret_reference: null } as EdielMailboxRow
    const rows = [bare, { ...bare, imap_host: 'imap.example.invalid', username: 'egen', secret_reference: 'env:EGEN_FIXTURE' }, { ...bare, company_id: 'a' }]
    vi.stubEnv('GRIDEX_SHARED_EDIEL_PRODUCTION_IMAP_HOST', undefined)
    const before = rows.map(resolveEffectiveMailboxForPolling)
    for (const [name, value] of [['IMAP_HOST', 'imap.example.invalid'], ['AUTHSERV_ID', 'mail.example.invalid'], ['RECEIVED_BY', 'smtpin.example.invalid']]) vi.stubEnv('GRIDEX_SHARED_EDIEL_PRODUCTION_' + name, value)
    expect(rows.map(resolveEffectiveMailboxForPolling)).toEqual(before)
    expect(before[0]).toMatchObject({ imap_host: null, secret_reference: null })
  })

  it('holds a mailbox when its explicit reference cannot be resolved', () => {
    vi.stubEnv('MISSING_FIXTURE', undefined)
    vi.stubEnv('EDIEL_IMAP_PASSWORD', 'unrelated-fixture')
    expect(resolveMailboxPasswordFromSecretReference({
      id: mailboxId, environment, secret_reference: 'env:MISSING_FIXTURE',
    })).toBeNull()
  })

  it.each([{ rows: [] }, { rows: [{ company_id: 'a', environment, email_address: email }] }])(
    'does not provision a shared address while polling %j', async ({ rows }) => {
      vi.stubEnv('GRIDEX_SHARED_EDIEL_PRODUCTION_EMAIL', email)
      fetch.mockImplementation(async () => Response.json(rows))
      await expect(Promise.all([listConfiguredEdielMailboxes(options), listConfiguredEdielMailboxes(options)]))
        .resolves.toEqual([[], []])
      expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'GET'])
    },
  )

  const shared = { imap_host: 'imap.example.invalid', username: 'shared', id: mailboxId, company_id: null, environment, email_address: email, is_shared_platform_mailbox: true }
  it.each([[true,true], [true,false], [false,true], [false,false]])('holds conflicting address active=%s sharedOnly=%s', async (active, sharedOnly) => {
    fetch.mockImplementationOnce(async () => Response.json([shared]))
    fetch.mockImplementationOnce(async () => Response.json([shared, {
      id: 'other', environment, company_id: 'a', email_address: ' SHARED@example.invalid ', is_active: active,
    }], { headers: { 'Content-Range': '0-1/2' } }))
    await expect(listConfiguredEdielMailboxes({ ...options, mailboxId, sharedOnly })).resolves.toEqual([])
    const query = params(fetch.mock.calls[1][0])
    expect(params(fetch.mock.calls[0][0]).get('environment')).toBe('eq.production')
    expect(query.has('environment')).toBe(false)
    for (const key of ['company_id', 'id', 'is_active']) expect(query.has(key)).toBe(false)
  })

  it('holds two aliases of one physical account even with different company identifiers', async () => {
    fetch.mockImplementationOnce(async () => Response.json([shared]))
    fetch.mockImplementationOnce(async () => Response.json([shared, {
      ...shared, id: 'other', company_id: 'a', email_address: 'alias@example.invalid', imap_port: 993,
    }], { headers: { 'Content-Range': '0-1/2' } }))
    await expect(listConfiguredEdielMailboxes(options)).resolves.toEqual([])
  })

  it('holds a production account also registered under an inactive test alias', async () => {
    fetch.mockImplementationOnce(async () => Response.json([shared]))
    fetch.mockImplementationOnce(async input => {
      const inventory = params(input).has('environment') ? [shared] : [shared, {
        ...shared, id: 'test', environment: 'test', email_address: 'test@example.invalid', is_active: false,
      }]
      return Response.json(inventory, { headers: { 'Content-Range': '0-' + (inventory.length - 1) + '/' + inventory.length } })
    })
    await expect(listConfiguredEdielMailboxes(options)).resolves.toEqual([])
  })

  // E02, OPS-081: databasen lämnar högst 1 000 rader per svar.
  const manyOwners = (total: number, conflictLast = false) => {
    const rows = [shared, ...Array.from({ length: total - 1 }, (_, n) => ({
      id: 'inactive-' + n, company_id: 'c' + n, environment, email_address: `b${n}@example.invalid`, imap_host: 'imap.example.invalid', imap_port: 993, username: 'b' + n,
    }))]
    if (conflictLast) rows[total - 1] = { ...shared, id: 'other', company_id: 'a', imap_port: 993 } as never
    fetch.mockImplementationOnce(async () => Response.json([shared]))
    fetch.mockImplementation(async input => {
      const from = Number(params(input).get('offset') ?? 0), page = rows.slice(from, from + 1000)
      return Response.json(page, { headers: { 'Content-Range': `${from}-${from + page.length - 1}/${total}` } })
    })
  }
  it.each([999, 1000, 1001, 2500])('hämtar den aktiva brevlådan när ägarlistan har %i rader', async total => {
    manyOwners(total)
    await expect(listConfiguredEdielMailboxes(options)).resolves.toEqual([shared])
  })

  it('stoppar brevlådan när en annan ägare har samma adress på sista sidan', async () => {
    manyOwners(1001, true)
    await expect(listConfiguredEdielMailboxes(options)).resolves.toEqual([])
  })

  it('holds shared polling on incomplete ownership results', async () => {
    fetch.mockImplementationOnce(async () => Response.json([shared]))
    fetch.mockImplementationOnce(async () => Response.json([shared], { headers: { 'Content-Range': '0-0/2' } }))
    await expect(listConfiguredEdielMailboxes(options)).resolves.toEqual([])
  })

  it.each([{ companyId: 'company-a' }, { mailboxId }])('never escapes a scoped query %o', async filter => {
    vi.stubEnv('GRIDEX_SHARED_EDIEL_PRODUCTION_EMAIL', email)
    fetch.mockImplementation(async () => Response.json([]))
    await expect(listConfiguredEdielMailboxes({ ...options, ...filter })).resolves.toEqual([])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][1]?.method).toBe('GET')
  })

  it('leaves legacy rows unchanged and excludes company-owned mailboxes even if flagged', async () => {
    vi.stubEnv('GRIDEX_SHARED_EDIEL_PRODUCTION_EMAIL', email)
    const legacy = { imap_host: 'imap.example.invalid', username: 'legacy', id: 'legacy', email_address: 'legacy@example.invalid', company_id: null, environment, metadata: { scope: 'platform_shared' }, is_shared_platform_mailbox: false }
    const flagged = { ...shared, company_id: null, environment, metadata: {}, is_shared_platform_mailbox: true }
    fetch.mockImplementationOnce(async () => Response.json([legacy, flagged, { ...flagged, company_id: 'company-a' }]))
    fetch.mockImplementationOnce(async () => Response.json([legacy, flagged], { headers: { 'Content-Range': '0-1/2' } }))
    await expect(listConfiguredEdielMailboxes(options)).resolves.toEqual([legacy, flagged])
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[0][1]?.method).toBe('GET')
  })
})

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'admin' }) }))
vi.mock('@/lib/inbound-mail/edielInboundProcessor', () => ({}))
vi.mock('@/lib/inbound-mail/edielMailboxPoller', () => ({
  listConfiguredEdielMailboxes: vi.fn(async () => []),
  pollEdielMailbox: vi.fn(),
}))

describe('administrative mailbox boundaries', () => {
  it('rechecks ownership before resuming a UID', async () => {
    const { resumeEdielImapUidAction } = await import('@/app/admin/inbound-mail/actions')
    const service = await import('@/lib/inbound-mail/edielMailboxPoller')
    const form = new FormData()
    form.set('mailbox_id', mailboxId)
    form.set('scope', 'a'.repeat(64))
    form.set('uid', '1')
    await expect(resumeEdielImapUidAction(form)).rejects.toThrow('Den aktiva')
    expect(service.listConfiguredEdielMailboxes).toHaveBeenCalledWith({ mailboxId })
    expect(service.pollEdielMailbox).not.toHaveBeenCalled()
  })

  it.each(['deactivateSharedMailboxProfileAction', 'deleteSharedMailboxProfileAction'] as const)(
    'limits %s to platform rows and requires confirmation before audit', async action => {
      const actions = await import('@/app/admin/inbound-mail/actions')
      const form = new FormData()
      form.set('mailbox_id', mailboxId)
      form.set('confirm_delete', 'DELETE')
      fetch.mockImplementationOnce(async () => Response.json(databaseError, { status: 406 }))
      await expect(actions[action](form)).rejects.toMatchObject({ code: databaseError.code })
      expect(fetch).toHaveBeenCalledTimes(1)
      const query = params(fetch.mock.calls[0][0])
      expect(query.get('company_id')).toBe('is.null')
      expect(query.get('select')).toBe('id')
    },
  )
})
