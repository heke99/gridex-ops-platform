// r4456 24.2. Run only on a fresh isolated PostgreSQL test cluster.
// The SMTP and IMAP boundaries are local fixtures, never real services.
import { vi } from 'vitest'

const inbox = vi.hoisted(() => ({ serial: 0, sources: [] as Array<{ uid: number; source: Buffer }> }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>()
  return {
    ...actual,
    pollEdielMailbox: async ({ mailbox: box }: Parameters<typeof actual.pollEdielMailbox>[0]) => {
      const stored: string[] = []
      for (const { uid, source } of inbox.sources.splice(0))
        stored.push(
          (
            await actual.storeMailboxFetchMessage({
              mailbox: box,
              message: { uid, internalDate: new Date(Date.now() - 60_000 + uid * 1000), source },
              transport: { accountScope: 'c'.repeat(64), folder: 'INBOX', uidValidity: 1 },
            })
          ).id,
        )
      return {
        mailboxId: box.id,
        mailboxName: box.mailbox_name,
        companyId: box.company_id,
        environment: box.environment,
        outcome: 'complete',
        fetched: stored.length,
        stored: stored.length,
        deduped: 0,
        errors: [],
        inboundEmailMessageIds: stored,
        dedupedInboundEmailMessageIds: [],
      }
    },
  }
})

vi.mock('@/__tests__/helpers/fullCanonicalSchemaDatabase', async (original) => ({
  ...(await original<object>()),
  createFullCanonicalDatabase: (await import('./helpers/newPrincipalNativeDatabase')).nativeDatabase,
}))
vi.mock('@/__tests__/helpers/newPrincipalPlatform', async (original) => {
  const actual = await original<typeof import('@/__tests__/helpers/newPrincipalPlatform')>()
  return {
    ...actual,
    get customerFiles() {
      return actual.customerFiles
    },
    advancePrincipalClock: (await import('./helpers/newPrincipalNativeDatabase')).nativeClock,
    platform: (db: Parameters<typeof actual.platform>[0]) => actual.platform(db, true),
    useNativeTransportProof: true,
    acceptIncoming: (source: Buffer) => inbox.sources.push({ uid: ++inbox.serial, source }),
  }
})
import '@/__tests__/r4456-new-principal-lifecycle.test'

vi.mock('@/lib/inbound-mail/runDurableE66', async (original) => {
  const actual = await original<typeof import('@/lib/inbound-mail/runDurableE66')>()
  return {
    ...actual,
    prepareDurableE66Work: async (input: Parameters<typeof actual.prepareDurableE66Work>[0]) => {
      if (process.env.R4456_SIMULATED_ISSUER === '1') {
        const { provideExternalHistory } = await import('./helpers/newPrincipalNativeDatabase')
        for (const source of input.sourceIds) await provideExternalHistory(source, input.actorUserId)
      }
      return actual.prepareDurableE66Work(input)
    },
  }
})
