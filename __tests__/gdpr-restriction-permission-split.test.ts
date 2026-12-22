// finding: GDPR-RESTRICT-03 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// Egen behörighet för art. 18: customers.restriction.execute tillämpar och
// häver en begränsning i rätt bolag; customers.erasure.execute gäller bara
// radering. Varje SQL-kommando kontrollerar behörigheten igen. Revisionen
// visar vem som tillämpade och hävde och på vilken grund (skäl/rättslig grund).
// Hävning kräver fortfarande dokumenterat beslut och registrerad underrättelse.
import { applyOwnerDecisionRoleProfiles } from './helpers/staffRoleProfiles'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getRoleProfilePermissions, ROLE_PERMISSION_PROFILES } from '@/lib/admin/accessModel'
import { getAdminNavigationGroups } from '@/lib/admin/navigation'
import { getPermissionMeta } from '@/lib/rbac/catalog'
import {
  ERASURE_FORWARDS, ERASURE_PERMISSION, PROCESSING_RESTRICTIONS, RESTRICTION_COMMANDS_PERMISSION, RESTRICTION_ENFORCEMENT,
  RESTRICTION_PERMISSION,
  asServiceRole, createGdprDatabase,
} from './helpers/gdprErasureDatabase'

const RESTRICTION_HOLDERS = ['admin', 'company_admin', 'customer_service_manager', 'operations_agent', 'operations_manager', 'super_admin']
const ERASURE_HOLDERS = ['admin', 'company_admin', 'operations_agent', 'operations_manager', 'super_admin']

describe('GDPR-RESTRICT-03: behörighetsmodellen', () => {
  it('customers.restriction.execute finns i katalogen och ges uttryckligen till avsedda roller', () => {
    expect(getPermissionMeta('customers.restriction.execute')).toMatchObject({
      label: 'Begränsa behandling av kunduppgifter (GDPR art. 18)', area: 'Kunder', risk: 'high',
    })
    const holders = (permission: string) => Object.keys(ROLE_PERMISSION_PROFILES)
      .filter((role) => getRoleProfilePermissions(role).includes(permission)).sort()
    expect(holders('customers.restriction.execute')).toEqual(RESTRICTION_HOLDERS)
    expect(holders('customers.erasure.execute')).toEqual(ERASURE_HOLDERS)
  })

  it('den nativa profilen och role_permissions matchar TS-modellen', async () => {
    const db = await createGdprDatabase()
    await db.exec(`insert into public.roles(key) select unnest(array['super_admin','company_admin','admin','operations_manager',
      'operations_agent','customer_service_agent','customer_service_manager','finance_readonly'])`)
    // Den senare faktureringsprofilen (20261203100000) bygger på den applicerade profilen och behåller GDPR-behörigheterna.
    for (const file of [ERASURE_PERMISSION, RESTRICTION_PERMISSION, '20261203100000_company_billing_settings_command.sql', '20261208700100_ediel_energy_sharing_staff_role_profile.sql']) await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
    await applyOwnerDecisionRoleProfiles(db)
    const granted = await db.query<{ role_key: string }>(
      `select role_key from public.role_permissions where permission_key = 'customers.restriction.execute' order by role_key`)
    expect(granted.rows.map((row) => row.role_key)).toEqual(RESTRICTION_HOLDERS)
    for (const role of Object.keys(ROLE_PERMISSION_PROFILES)) {
      const { rows } = await db.query<{ p: string[] }>('select public.gridex_staff_role_profile_v1($1) p', [role])
      expect(rows[0].p, role).toEqual(getRoleProfilePermissions(role).sort())
    }
    await db.exec(readFileSync(`supabase/migrations/${RESTRICTION_PERMISSION}`, 'utf8'))
    const again = await db.query<{ n: number }>(`select count(*)::int n from public.role_permissions where permission_key = 'customers.restriction.execute'`)
    expect(again.rows).toEqual([{ n: RESTRICTION_HOLDERS.length }])
    await db.close()
  }, 60_000)

  it('menyn visar GDPR med någon av behörigheterna', () => {
    const items = (permissions: string[]) => getAdminNavigationGroups({ permissions, isPlatformAdmin: false })
      .flatMap((group) => group.items.map((item) => item.href))
    expect(items(['customers.restriction.execute'])).toContain('/admin/gdpr')
    expect(items(['customers.erasure.execute'])).toContain('/admin/gdpr')
    expect(items(['customers.read'])).not.toContain('/admin/gdpr')
  })
})

const id = (n: number) => `35000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2)
const restrictor = id(3), eraser = id(4), lifter = id(5), foreignRestrictor = id(6)
const customer = id(10), foreignCustomer = id(11)

let db: PGlite

async function run<T>(sql: string, params: unknown[] = []) {
  await db.exec('savepoint step')
  try {
    const result = await db.query<T>(sql, params)
    await db.exec('release savepoint step')
    return result
  } catch (error) {
    await db.exec('rollback to savepoint step; release savepoint step')
    throw error
  }
}

async function call<T = Record<string, unknown>>(fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, index) => `$${index + 1}`).join(', ')
  const { rows } = await run<{ result: T }>(`select public.${fn}(${params}) as result`, args)
  return rows[0].result
}

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

const apply = (actor: string, overrides: Record<string, unknown> = {}, customerId = customer, companyId = company) =>
  call<{ restrictionId: string; reference: string }>('gridex_apply_customer_processing_restriction_v1', companyId, customerId, actor, {
    gridexRole: 'controller', requestChannel: 'customer', reasonCode: 'objection_pending',
    reason: 'Kunden invänder mot direktmarknadsföring; prövas enligt art. 21.1.',
    categories: ['contact_channels'], operations: ['communications'],
    reassessmentResponsible: actor, reassessmentDue: inDays(30), ...overrides,
  })

const audit = async (restrictionId: string) =>
  (await db.query<{ action: string; actor_user_id: string; metadata: Record<string, unknown> }>(
    `select action, actor_user_id, metadata from public.audit_logs where entity_type = 'customer_processing_restriction'
     and entity_id = $1 order by created_at, action`, [restrictionId])).rows

const decision = { rationale: 'Invändningen är prövad; berättigade skäl väger tyngre.', liftGround: 'objection_rejected' }

beforeAll(async () => {
  db = await createGdprDatabase({
    forwards: [...ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_ENFORCEMENT, RESTRICTION_PERMISSION, RESTRICTION_COMMANDS_PERMISSION],
    extraTables: ['customer_operation_tasks', 'tenant_email_outbox', 'manual_email_outbox', 'grid_owner_information_requests',
      'ediel_messages', 'ediel_outbox', 'partner_exports', 'invoice_export_items', 'customer_operation_jobs'],
  })
  await db.query(`insert into public.companies(id, name) values($1, 'A'), ($2, 'B')`, [company, otherCompany])
  await db.query(`insert into public.test_actor_grants values
    ($1, $5, 'customers.restriction.execute'), ($2, $5, 'customers.erasure.execute'), ($3, $5, 'customers.restriction.execute'),
    ($4, $6, 'customers.restriction.execute')`, [restrictor, eraser, lifter, foreignRestrictor, company, otherCompany])
  await db.exec(asServiceRole)
}, 60_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec('begin')
  for (const [customerId, companyId, number] of [[customer, company, 'P-1'], [foreignCustomer, otherCompany, 'P-2']]) {
    await db.query(`insert into public.customers(id, company_id, customer_number, name, full_name, customer_type, email, status)
      values($1, $2, $3, 'Eva Ek', 'Eva Ek', 'private', 'eva@example.test', 'inactive')`, [customerId, companyId, number])
  }
})
afterEach(async () => { await db.exec('rollback') })

describe('GDPR-RESTRICT-03: behörigheterna är åtskilda i varje SQL-kommando', () => {
  it('en användare med bara raderingsbehörighet kan inte tillämpa, ompröva, undanta eller häva', async () => {
    await expect(apply(eraser)).rejects.toMatchObject({ code: '42501', message: 'customer_restriction_permission_required' })
    const { restrictionId } = await apply(restrictor)
    const denied = { code: '42501', message: 'customer_restriction_permission_required' }
    await expect(call('gridex_reassess_customer_processing_restriction_v1', company, restrictionId, eraser,
      { reassessmentResponsible: restrictor, reassessmentDue: inDays(40), note: 'Ny omprövning.' })).rejects.toMatchObject(denied)
    await expect(call('gridex_record_customer_restriction_exception_v1', company, restrictionId, eraser,
      { operation: 'communications', ground: 'legal_claims', documentation: 'Svar i tvist krävs skriftligt.', evidenceReference: 'T-9' }))
      .rejects.toMatchObject(denied)
    await expect(call('gridex_decide_customer_restriction_lift_v1', company, restrictionId, eraser, decision)).rejects.toMatchObject(denied)
    await call('gridex_decide_customer_restriction_lift_v1', company, restrictionId, restrictor, decision)
    await expect(call('gridex_record_customer_restriction_lift_notice_v1', company, restrictionId, eraser,
      { notifiedAt: new Date().toISOString(), channel: 'letter' })).rejects.toMatchObject(denied)
    await call('gridex_record_customer_restriction_lift_notice_v1', company, restrictionId, restrictor,
      { notifiedAt: new Date().toISOString(), channel: 'letter' })
    await expect(call('gridex_lift_customer_processing_restriction_v1', company, restrictionId, eraser)).rejects.toMatchObject(denied)
  })

  it('en användare med bara begränsningsbehörighet kan inte registrera eller verkställa radering', async () => {
    await expect(call('gridex_register_customer_erasure_case_v1', company, customer, restrictor,
      { requestChannel: 'customer', gridexRole: 'controller', receivedAt: '2026-11-30' }))
      .rejects.toMatchObject({ code: '42501', message: 'customer_erasure_permission_required' })
    await expect(call('gridex_register_customer_erasure_case_v1', company, customer, eraser,
      { requestChannel: 'customer', gridexRole: 'controller', receivedAt: '2026-11-30' })).resolves.toBeTruthy()
  })

  it('behörigheten gäller bara i rätt bolag och ansvarig för omprövning måste ha den', async () => {
    await expect(apply(foreignRestrictor)).rejects.toMatchObject({ message: 'customer_restriction_permission_required' })
    await expect(apply(foreignRestrictor, {}, foreignCustomer, otherCompany)).resolves.toBeTruthy()
    await expect(apply(restrictor, { reassessmentResponsible: eraser }))
      .rejects.toMatchObject({ code: '22023', message: 'customer_restriction_responsible_invalid' })
    await db.exec(`select set_config('request.jwt.claims', '{"role":"authenticated"}', false)`)
    await expect(apply(restrictor)).rejects.toMatchObject({ message: 'customer_restriction_service_role_required' })
    await db.exec(asServiceRole)
  })
})

describe('GDPR-RESTRICT-03: revision av vem och på vilken grund', () => {
  it('tillämpning loggar aktör, skälskod och artikel', async () => {
    const { restrictionId } = await apply(restrictor)
    const [applied] = (await audit(restrictionId)).filter((row) => row.action === 'customer_restriction.applied')
    expect(applied).toMatchObject({
      actor_user_id: restrictor,
      metadata: expect.objectContaining({ applied_by: restrictor, reason_code: 'objection_pending', legal_basis: 'GDPR art. 18.1 d' }),
    })
    expect(JSON.stringify(applied.metadata)).not.toContain('direktmarknadsföring')
  })

  it('hävning kräver grund, beslut och underrättelse och loggar vem som beslutade och hävde', async () => {
    const { restrictionId } = await apply(restrictor)
    await expect(call('gridex_decide_customer_restriction_lift_v1', company, restrictionId, restrictor, { rationale: decision.rationale }))
      .rejects.toMatchObject({ code: '22023', message: 'customer_restriction_lift_ground_invalid' })
    await expect(call('gridex_decide_customer_restriction_lift_v1', company, restrictionId, restrictor, { ...decision, liftGround: 'because' }))
      .rejects.toMatchObject({ code: '22023', message: 'customer_restriction_lift_ground_invalid' })
    await call('gridex_decide_customer_restriction_lift_v1', company, restrictionId, restrictor, decision)
    await expect(call('gridex_lift_customer_processing_restriction_v1', company, restrictionId, lifter))
      .rejects.toMatchObject({ code: '55000', message: 'customer_restriction_subject_notification_required' })
    const notifiedAt = new Date().toISOString()
    await call('gridex_record_customer_restriction_lift_notice_v1', company, restrictionId, restrictor, { notifiedAt, channel: 'email' })
    await call('gridex_lift_customer_processing_restriction_v1', company, restrictionId, lifter)

    const rows = await audit(restrictionId)
    const decided = rows.find((row) => row.action === 'customer_restriction.lift_decided')
    expect(decided).toMatchObject({ actor_user_id: restrictor,
      metadata: expect.objectContaining({ lift_decided_by: restrictor, lift_ground: 'objection_rejected', reason_code: 'objection_pending' }) })
    const lifted = rows.find((row) => row.action === 'customer_restriction.lifted')
    expect(lifted).toMatchObject({ actor_user_id: lifter,
      metadata: expect.objectContaining({ lifted_by: lifter, lift_decided_by: restrictor, lift_ground: 'objection_rejected',
        applied_by: restrictor, reason_code: 'objection_pending', legal_basis: 'GDPR art. 18.1 d', notification_channel: 'email' }) })
    expect(JSON.stringify(rows.map((row) => row.metadata))).not.toContain(decision.rationale)
    const stored = await db.query<{ lift_ground: string; lifted_by: string }>(
      'select lift_ground, lifted_by from public.customer_processing_restrictions where id = $1', [restrictionId])
    expect(stored.rows).toEqual([{ lift_ground: 'objection_rejected', lifted_by: lifter }])
  })
})
