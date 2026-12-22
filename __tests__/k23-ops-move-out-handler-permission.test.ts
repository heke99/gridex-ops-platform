// finding: K23
// Ägarbeslut: i OPS registrerar handläggare och företagsadministratörer
// (customers.move_out.register) en utflytt. masterdata.write ensamt räcker inte.
import { applyOwnerDecisionRoleProfiles } from './helpers/staffRoleProfiles'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getRoleProfilePermissions, hasPermissionRequirement, type PermissionRequirement } from '@/lib/admin/accessModel'

const io = vi.hoisted(() => ({ permissions: [] as string[], requirements: [] as unknown[], dbReads: 0 }))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  isPlatformAdminContext: () => false,
  requireAdminActionAccess: vi.fn(async (requirement: string[] | PermissionRequirement) => {
    io.requirements.push(requirement)
    const normalized = Array.isArray(requirement) ? { allOf: requirement } : requirement
    if (!hasPermissionRequirement(io.permissions, normalized)) throw new Error('Forbidden')
    return { userId: 'actor', companyId: 'company-A', permissions: io.permissions }
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: () => { io.dbReads += 1; throw new Error('stop-after-authorization') },
    rpc: () => { throw new Error('Unexpected lifecycle write') },
  },
}))

import { closeCustomerLifecycleAction } from '@/app/admin/customers/[id]/profile-actions.part-1'
import { IDLE_CUSTOMER_ACTION_STATE } from '@/app/admin/customers/[id]/customer-action-state'
import { getPermissionMeta } from '@/lib/rbac/catalog'

function form(mode: 'move_out' | 'terminate') {
  const data = new FormData()
  data.set('customer_id', 'customer-1')
  data.set('confirm_close', 'AVSLUTA')
  data.set('lifecycle_mode', mode)
  data.set('move_out_date', '2026-12-31')
  return data
}

beforeEach(() => { io.permissions = []; io.requirements.length = 0; io.dbReads = 0 })

it('K23: masterdata.write utan handläggarbehörighet får inte registrera utflytt', async () => {
  io.permissions = ['masterdata.write']
  await expect(closeCustomerLifecycleAction(IDLE_CUSTOMER_ACTION_STATE, form('move_out')))
    .resolves.toMatchObject({ status: 'error', code: 'forbidden' })
  expect(io.dbReads).toBe(0)
  expect(io.requirements).toEqual([{ allOf: ['masterdata.write', 'customers.move_out.register'] }])
})

it('K23: handläggarbehörighet utan masterdata.write räcker inte heller', async () => {
  io.permissions = ['customers.move_out.register']
  await expect(closeCustomerLifecycleAction(IDLE_CUSTOMER_ACTION_STATE, form('move_out')))
    .resolves.toMatchObject({ status: 'error', code: 'forbidden' })
  expect(io.dbReads).toBe(0)
})

it('K23: handläggaren passerar behörighetskontrollen och kommandot fortsätter till tenantläsningen', async () => {
  io.permissions = ['masterdata.write', 'customers.move_out.register']
  await closeCustomerLifecycleAction(IDLE_CUSTOMER_ACTION_STATE, form('move_out'))
  expect(io.dbReads).toBe(1)
})

it('negativ kontroll: avslut utan flytt behåller sin befintliga behörighet', async () => {
  io.permissions = ['masterdata.write']
  await closeCustomerLifecycleAction(IDLE_CUSTOMER_ACTION_STATE, form('terminate'))
  expect(io.requirements).toEqual([['masterdata.write']])
  expect(io.dbReads).toBe(1)
})

it('K23: behörigheten finns i katalogen så att den kan tilldelas handläggare', () => {
  expect(getPermissionMeta('customers.move_out.register')).toMatchObject({
    label: 'Registrera utflytt (handläggare)', area: 'Kunder', risk: 'high',
  })
})

describe('K23: rollprofiler (medlemskap) för utflytt i OPS', () => {
  it.each([
    ['operations_agent', true],
    ['operations_manager', true],
    ['company_admin', true],
    ['admin', true],
    ['super_admin', true],
    ['customer_service_agent', false],
    ['customer_service_manager', false],
    ['sales_manager', false],
    ['finance_readonly', false],
  ])('%s via medlemskap: får registrera utflytt = %s', async (role, allowed) => {
    io.permissions = getRoleProfilePermissions(role)
    const result = await closeCustomerLifecycleAction(IDLE_CUSTOMER_ACTION_STATE, form('move_out'))
    if (allowed) expect(io.dbReads).toBe(1)
    else {
      expect(result).toMatchObject({ status: 'error', code: 'forbidden' })
      expect(io.dbReads).toBe(0)
    }
  })

  it('den nativa personalprofilen ger samma behörighet som TS-modellen', async () => {
    const { PGlite } = await import('@electric-sql/pglite')
    const { readFileSync } = await import('node:fs')
    const db = new PGlite()
    await db.exec('create role anon; create role authenticated; create role service_role;')
    await db.exec(`create table public.roles(id uuid, key text); create table public.permissions(id uuid, key text);
      create table public.role_permissions(role_id uuid, role_key text, permission_id uuid, permission_key text, effect text);
      insert into public.permissions values (gen_random_uuid(), 'customers.move_out.register');
      insert into public.roles select gen_random_uuid(), k from unnest(array['super_admin','company_admin','admin','operations_agent','customer_service_agent']) k;`)
    await db.exec(readFileSync('supabase/migrations/20261202170200_staff_role_profile_move_out_register.sql', 'utf8'))
    await db.exec(readFileSync('supabase/migrations/20261202190000_staff_role_profile_move_out_admins.sql', 'utf8'))
    const granted = await db.query<{ role_key: string }>('select role_key from public.role_permissions order by role_key')
    expect(granted.rows.map((row) => row.role_key)).toEqual(['admin', 'company_admin', 'super_admin'])
    // GDPR (ägarbeslut 2026-12-02): nästa framåtprofil lägger till customers.erasure.execute.
    await db.exec('alter table public.permissions add column if not exists name text, add column if not exists description text, add column if not exists category text, add column if not exists is_active boolean, add unique (key)')
    await db.exec(readFileSync('supabase/migrations/20261203020010_customer_erasure_permission_profile.sql', 'utf8'))
    // GDPR art. 18: framåtprofilen lägger till customers.restriction.execute.
    await db.exec(readFileSync('supabase/migrations/20261203020060_customer_restriction_permission_profile.sql', 'utf8'))
    // Faktureringsinställningar (ägarbeslut 2026-12-02): nästa framåtprofil lägger till billing.settings.manage för administratörerna.
    await db.exec(readFileSync('supabase/migrations/20261203100000_company_billing_settings_command.sql', 'utf8'))
    // V2-ED-DDQ: energidelningsprofilen läggs till additivt för handläggare och administratörer.
    await db.exec(readFileSync('supabase/migrations/20261208700100_ediel_energy_sharing_staff_role_profile.sql', 'utf8'))
    await applyOwnerDecisionRoleProfiles(db)
    const handlers = ['operations_agent', 'operations_manager', 'company_admin', 'admin', 'super_admin']
    for (const role of [...handlers, 'customer_service_agent', 'customer_service_manager', 'white_label_platform_admin']) {
      const { rows } = await db.query<{ p: string[] }>('select public.gridex_staff_role_profile_v1($1) p', [role])
      expect(rows[0].p).toEqual(getRoleProfilePermissions(role).sort())
      expect(rows[0].p.includes('customers.move_out.register')).toBe(handlers.includes(role))
      // Den senare faktureringsprofilen behåller GDPR-behörigheterna från 020010/020060.
      expect(rows[0].p.includes('customers.erasure.execute')).toBe(handlers.includes(role))
      expect(rows[0].p.includes('customers.restriction.execute')).toBe([...handlers, 'customer_service_manager'].includes(role))
      expect(rows[0].p.includes('billing.settings.manage')).toBe(['company_admin', 'admin', 'super_admin'].includes(role))
    }
    await db.close()
  })
})
