import { beforeEach, describe, expect, it, vi } from 'vitest'
import { processEdielOutboxAction, processEdielOutboxWithResultAction } from '@/app/admin/ediel/outbox/actions'

const processOutbox = vi.hoisted(() => vi.fn(async () => ({
  processed: 0, sent: 0, failed: 0, blocked: 0, deliveryUncertain: 0, stoppedBy: 'queue_empty',
})))

vi.mock('@/lib/ediel/outbox/processEdielOutbox', () => ({ processEdielOutbox: processOutbox }))
vi.mock('@/lib/ediel/outbox/sendOutboxItem', () => ({ sendOutboxItem: vi.fn() }))
vi.mock('@/lib/ediel/actionAccess', () => ({ requireEdielSendActionAccess: async () => ({ userId: 'synthetic-actor' }) }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: async () => ({ companyId: 'synthetic-company' }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const actions = [
  { name: 'original queue action', process: processEdielOutboxAction },
  { name: 'queue form result action', process: (form: FormData) => processEdielOutboxWithResultAction(null, form) },
]

function formWithEnvironment(...environments: FormDataEntryValue[]) {
  const form = new FormData()
  for (const environment of environments) form.append('environment', environment)
  form.set('limit', '10')
  return form
}

beforeEach(() => processOutbox.mockClear())

describe.each(actions)('$name', ({ process }) => {
  it.each([
    { submitted: '', expected: null },
    { submitted: 'test', expected: 'test' },
    { submitted: 'production', expected: 'production' },
  ])('keeps the selected $submitted environment', async ({ submitted, expected }) => {
    await process(formWithEnvironment(submitted))
    expect(processOutbox).toHaveBeenCalledExactlyOnceWith({
      actorUserId: 'synthetic-actor', companyId: 'synthetic-company', environment: expected, limit: 10,
    })
  })

  it.each([
    { label: 'missing environment', values: [] },
    { label: 'unknown environment', values: ['unknown'] },
    { label: 'duplicate selection', values: ['test', 'production'] },
    { label: 'file instead of environment', values: [new File(['test'], 'environment.txt')] },
  ])('refuses $label without processing any row', async ({ values }) => {
    await expect(process(formWithEnvironment(...values))).rejects.toThrow('Välj en giltig miljö för Ediel-kön.')
    expect(processOutbox).not.toHaveBeenCalled()
  })
})
