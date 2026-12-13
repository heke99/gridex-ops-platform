import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reconcileCustomerApplicationContinuationJobs } from '@/lib/website/customerApplicationReconciliation'

const ports = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>() }))

vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://continuation.example.invalid', 'synthetic-test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: ports.fetch },
    }),
  }
})

const workflow = {
  id: '62000000-0000-4000-8000-000000000001',
  company_id: '62000000-0000-4000-8000-000000000002',
  customer_id: '62000000-0000-4000-8000-000000000003',
  customer_application_id: '62000000-0000-4000-8000-000000000004',
  operation_id: '62000000-0000-4000-8000-000000000005',
}

type Job = Record<string, unknown> & {
  id: string
  company_id: string
  workflow_id: string
  status: string
  attempts: number
  max_attempts: number
  lifecycle_blocked_by_tenant: boolean
}

let job: Job
let beforeUpdate: () => void
const updates: URL[] = []

beforeEach(() => {
  job = {
    id: '62000000-0000-4000-8000-000000000006',
    company_id: workflow.company_id,
    workflow_id: workflow.id,
    status: 'failed',
    attempts: 1,
    max_attempts: 3,
    lifecycle_blocked_by_tenant: false,
    last_error_code: 'synthetic_retryable_failure',
  }
  updates.length = 0
  beforeUpdate = () => {}
  ports.fetch.mockReset().mockImplementation(async (request, options) => {
    const url = new URL(request instanceof Request ? request.url : String(request))
    if (options?.method === 'GET' && url.pathname === '/rest/v1/customer_application_workflows') {
      return Response.json([workflow])
    }
    if (options?.method === 'GET' && url.pathname === '/rest/v1/customer_operation_jobs') {
      expect(url.searchParams.get('job_type')).toBe('eq.customer_application_continuation')
      expect(url.searchParams.get('workflow_id')).toBe(`in.(${workflow.id})`)
      return Response.json([job])
    }
    if (options?.method === 'PATCH' && url.pathname === '/rest/v1/customer_operation_jobs') {
      updates.push(url)
      beforeUpdate()
      const matching = [...url.searchParams].every(([key, value]) =>
        key === 'select' || value === `eq.${String(job[key])}`,
      )
      if (matching) Object.assign(job, JSON.parse(String(options.body)))
      if (!url.searchParams.has('select')) return new Response(null, { status: 204 })
      return Response.json(matching ? [{ id: job.id }] : [])
    }
    throw new Error('Unexpected synthetic continuation queue request')
  })
})

describe('customer application continuation reconciliation', () => {
  it('preserves the lifecycle blocker and counts the job as skipped', async () => {
    job.status = 'blocked'
    job.lifecycle_blocked_by_tenant = true
    job.last_error_code = 'tenant_lifecycle_blocked'
    const before = { ...job }

    expect(await reconcileCustomerApplicationContinuationJobs()).toMatchObject({ checked: 1, requeued: 0, skipped: 1 })
    expect(job).toEqual(before)
  })

  it('preserves a worker claim made between the read and the update', async () => {
    beforeUpdate = () => Object.assign(job, { status: 'running', attempts: 2, locked_by: 'synthetic-worker', lock_token: 'synthetic-lease' })

    expect(await reconcileCustomerApplicationContinuationJobs()).toMatchObject({ checked: 1, requeued: 0, skipped: 1 })
    expect(job).toMatchObject({ status: 'running', attempts: 2, locked_by: 'synthetic-worker', lock_token: 'synthetic-lease' })
  })

  it('uses the observed retry budget when deciding whether the update succeeded', async () => {
    beforeUpdate = () => { job.max_attempts = job.attempts }

    expect(await reconcileCustomerApplicationContinuationJobs()).toMatchObject({ checked: 1, requeued: 0, skipped: 1 })
    expect(job).toMatchObject({ status: 'failed', attempts: 1, max_attempts: 1 })
  })

  it('keeps a completed job with an exhausted budget unchanged', async () => {
    job.status = 'completed'
    job.attempts = job.max_attempts

    expect(await reconcileCustomerApplicationContinuationJobs()).toMatchObject({ checked: 1, requeued: 0, skipped: 1 })
    expect(updates).toHaveLength(0)
    expect(job.status).toBe('completed')
  })

  it.each(['failed', 'completed'])('counts one actual update for an eligible %s job', async status => {
    job.status = status

    expect(await reconcileCustomerApplicationContinuationJobs()).toMatchObject({ checked: 1, requeued: 1, skipped: 0 })
    expect(job).toMatchObject({ status: 'queued', attempts: 1, max_attempts: 3, last_error_code: null })
    expect(updates).toHaveLength(1)
    expect(Object.fromEntries(updates[0].searchParams)).toEqual({
      id: `eq.${job.id}`, company_id: `eq.${workflow.company_id}`, lifecycle_blocked_by_tenant: 'eq.false',
      status: `eq.${status}`, attempts: 'eq.1', max_attempts: 'eq.3', select: 'id',
    })
  })
})
