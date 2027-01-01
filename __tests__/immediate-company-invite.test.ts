import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { processCompanyProvisioningJobs, processInitialAdminInvite } from '@/lib/tenant/provisioningWorker'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
vi.mock('@/lib/auth/companyInvitationFlow', () => ({}))
vi.mock('@/lib/ediel/productionReadiness', () => ({}))

it('leaves competing and invalid claims alone', async () => {
  rpc.mockResolvedValueOnce({ data: [] })
  await expect(processInitialAdminInvite('company', 'key')).resolves.toBeUndefined()
  expect(rpc).toHaveBeenCalledWith('canonical_claim_initial_admin_invite', { p_company_id: 'company', p_key: 'key' })
  rpc.mockResolvedValueOnce({ data: [{ company_id: 'other' }] })
  await expect(processInitialAdminInvite('company', 'key')).rejects.toThrow('Invalid initial')
})

it.each([
  ['ett databasfel', { message: 'canceling statement due to lock timeout', code: '55P03', details: 'Key (email)=(person@prov.example.invalid)' }, 'canceling statement due to lock timeout · 55P03'],
  ['ett vanligt fel', new Error('ediel_snapshot_missing'), 'ediel_snapshot_missing'],
  ['ett tomt svar', null, 'Kontrollen av bolagets inställningar kunde inte slutföras.'],
])('sparar ett läsbart skäl utan uppgifter ur raden vid %s', async (_, thrown, saved) => {
  rpc.mockReset().mockResolvedValueOnce({ data: [{ id: 'job', company_id: 'company', job_key: 'ediel_readiness_revalidate', idempotency_key: 'key', lease_token: 'lease' }] })
    .mockResolvedValueOnce({ data: null })
  expect(await processCompanyProvisioningJobs({ workerId: 'prov', evaluateReadiness: () => Promise.reject(thrown) })).toEqual({ claimed: 1, completed: 0, failed: 1 })
  expect(rpc).toHaveBeenLastCalledWith('canonical_complete_company_provisioning_job', expect.objectContaining({ p_job_id: 'job', p_succeeded: false, p_error_message: saved }))
})

it('leases only the intended first admin attempt and refuses replay', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create sequence gridex_provisioning_claim_turn_seq;
      create table companies(id uuid, status text);
      create table company_invitations(company_id uuid, idempotency_key text, membership_role text,
        role_key text, status text, expires_at timestamptz, invited_user_id uuid, metadata jsonb);
      create function canonical_tenant_operation_decision(uuid,text) returns table(allowed boolean)
        language sql as $$ select $2='tenant.provisioning.execute' and
          (select status='onboarding' from public.companies where id=$1) $$;
      create table company_provisioning_jobs(id uuid default gen_random_uuid(), company_id uuid,
        job_key text, idempotency_key text, status text, attempt_count int, max_attempts int,
        available_at timestamptz, started_at timestamptz, claimed_at timestamptz, locked_at timestamptz,
        locked_by text, lease_token uuid, updated_at timestamptz, claim_turn bigint);
      insert into companies values(gen_random_uuid(),'onboarding'),(gen_random_uuid(),'inactive'),(gen_random_uuid(),'active');
      insert into company_invitations select id,'key','company_admin','company_admin','pending',
        now()+interval '1 day',null,'{"invite_source":"create_company_initial_admin"}' from companies;
      insert into company_provisioning_jobs(company_id,job_key,idempotency_key,status,attempt_count,max_attempts,available_at)
        select id,'auth_invite','key','pending',0,3,now() from companies;
    `)
    await db.exec(readFileSync('supabase/migrations/20261215403000_initial_invite_claim.sql','utf8'))
    const claim = async (status = 'onboarding', key = 'key') => (await db.query(
      'select * from canonical_claim_initial_admin_invite((select id from companies where status=$1),$2)', [status,key],
    )).rows
    await db.exec('set role authenticated')
    await expect(claim()).rejects.toThrow(/permission denied/)
    await db.exec('reset role')
    expect(await claim('active')).toEqual([])
    await db.exec("update company_invitations set metadata='{}'")
    expect(await claim()).toEqual([])
    await db.exec("update company_invitations set metadata=jsonb_build_object('invite_source','create_company_initial_admin')")
    expect(await claim('inactive')).toEqual([])
    expect(await claim('onboarding','other')).toEqual([])
    await db.exec('grant select on companies to service_role; set role service_role')
    expect(await claim()).toEqual([expect.objectContaining({ attempt_count: 1, lease_token: expect.any(String) })])
    expect(await claim()).toEqual([])
    await db.exec("reset role; update company_provisioning_jobs set status='pending'")
    expect(await claim()).toEqual([])
  } finally {
    await db.close()
  }
}, 30000)
