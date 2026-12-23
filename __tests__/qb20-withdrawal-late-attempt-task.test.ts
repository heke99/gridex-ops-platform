// Samlad åtgärdsplan 2026-12-19, avsnitt 13, rad 3v: "Sen ånger från kund utan
// e-post lämnar ingen logg som personal ser". Every refused late attempt now
// leaves a staff task in the contract's own company, one per contract and
// Swedish attempt day, whether or not the customer has an e-mail address.
// submitPortalWithdrawal is called end to end over PGlite with the real table
// DDL, the real composite customer/company foreign key and migration
// 20261231610000. Two companies (A and B) prove tenant isolation.
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown }))
const sender = vi.hoisted(() => ({ fail: null as string | null }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createPostgrestStandIn } = await import('./portal-withdrawal-postgrest')
  return { supabaseService: createPostgrestStandIn(() => port.db as PGlite) }
})
vi.mock('@/lib/email/companyEmailSettings', () => ({
  getEffectiveSender: vi.fn(async (companyId: string) => {
    if (sender.fail) throw new Error(sender.fail)
    const domain = companyId.endsWith('1') ? 'elbolaget.test' : 'annat.test'
    return { from: `Bolag <kund@${domain}>`, replyTo: null, mode: 'verified_domain', senderEmail: `kund@${domain}`, fromName: 'Bolag', domainVerifiedAt: '2026-01-01T00:00:00Z' }
  }),
}))

import { PortalWithdrawalPeriodPassedError, submitPortalWithdrawal } from '@/lib/customer-legal/portalWithdrawal'
import { WITHDRAWAL_LATE_ATTEMPT_TASK_TYPE, withdrawalLateAttemptTaskDescription } from '@/lib/email/withdrawalLateNotice'
import { createPortalWithdrawalDb, fixtureId as id, seedCompany, seedContract, seedCustomer } from './portal-withdrawal-fixture'

const db = () => port.db as PGlite
const A = id(1), B = id(2)
const withMail = id(10), noMail = id(14), noMailB = id(12), actor = id(40)
let contractNumber = 900

const SIGNED = '2026-12-05T10:00:00Z'
const DEADLINE = '2026-12-19T22:59:59.999Z'
const MIGRATION = path.join(process.cwd(), 'supabase', 'migrations', '20261231610000_withdrawal_late_attempt_task.sql')

function realDdl(table: string) {
  const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
  const found = schema.match(new RegExp(String.raw`CREATE TABLE public\.${table} \(.*?\n\);`, 's'))
  if (!found) throw new Error(`Missing real table DDL ${table}`)
  return found[0]
}

function realForeignKey(name: string) {
  const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
  const found = schema.match(new RegExp(String.raw`ALTER TABLE ONLY public\.customer_operation_tasks\s+ADD CONSTRAINT ${name} [^;]*;`, 's'))
  if (!found) throw new Error(`Missing real constraint ${name}`)
  return found[0]
}

async function contract(companyId: string, customerId: string) {
  const contractId = id(contractNumber++)
  await seedContract(db(), { id: contractId, companyId, customerId, signedAt: SIGNED, deadlineAt: DEADLINE })
  return contractId
}

async function late(contractId: string, customerId: string, companyId: string, at = '2026-12-22T08:30:00Z') {
  try {
    await submitPortalWithdrawal({ companyId, customerIds: [customerId], contractId, actorUserId: actor, now: new Date(at) })
  } catch (error) {
    expect(error).toBeInstanceOf(PortalWithdrawalPeriodPassedError)
    return (error as PortalWithdrawalPeriodPassedError).notice
  }
  throw new Error('expected the late attempt to be refused')
}

const tasks = async (contractId: string) => (await db().query<Row>(`SELECT company_id, customer_id, task_type, status, priority, title,
    description, resolved_at, metadata FROM customer_operation_tasks WHERE metadata->>'contractId' = $1 ORDER BY created_at`, [contractId])).rows

beforeAll(async () => {
  port.db = await createPortalWithdrawalDb()
  for (const table of ['company_email_settings', 'tenant_legal_profiles', 'email_event_rules']) await db().exec(realDdl(table))
  // The real primary/unique keys the composite foreign key needs, then the key itself.
  await db().exec(`ALTER TABLE customers ADD CONSTRAINT customers_id_company_uq UNIQUE (id, company_id);
    ALTER TABLE customer_operation_tasks ADD PRIMARY KEY (id);`)
  await db().exec(realForeignKey('customer_operation_tasks_customer_company_fk'))
  await db().exec(fs.readFileSync(MIGRATION, 'utf8'))
  await seedCompany(db(), A)
  await seedCompany(db(), B, 'Annat elbolag')
  await db().query(`UPDATE companies SET support_email = 'kundservice@elbolaget.test', phone = '08-111 11 11' WHERE id = $1`, [A])
  await db().query(`UPDATE companies SET support_email = 'hjalp@annat.test', phone = '031-222 22 22' WHERE id = $1`, [B])
  await seedCustomer(db(), { id: withMail, companyId: A })
  await seedCustomer(db(), { id: noMail, companyId: A, email: null, name: 'Utan E-post' })
  await seedCustomer(db(), { id: noMailB, companyId: B, email: null, name: 'Bertil Utan E-post' })
}, 60_000)
afterAll(async () => { await db().close() })
beforeEach(() => { sender.fail = null })

describe('row 3v: staff always see a refused late withdrawal, in the contract\'s own company', () => {
  it('a customer without e-mail: one open, high-priority task in company A telling staff to contact the customer', async () => {
    const contractId = await contract(A, noMail)
    expect(await late(contractId, noMail, A)).toBe('no_email')
    expect(await tasks(contractId)).toEqual([expect.objectContaining({
      company_id: A, customer_id: noMail, task_type: WITHDRAWAL_LATE_ATTEMPT_TASK_TYPE, status: 'open', priority: 'high',
      title: 'Sen ånger nekad: kontakta kunden', resolved_at: null,
      metadata: expect.objectContaining({ contractId, attemptDay: '2026-12-22', lastWithdrawalDay: '2026-12-21', noticeState: 'no_email', scopeType: 'contract' }),
    })])
    const [task] = await tasks(contractId)
    expect(String(task.description)).toContain('ingen e-postadress och fick inget mejl')
    expect(String(task.description)).toContain('sista dag 2026-12-21')
  })

  it('a customer with e-mail: the attempt is still recorded for staff, as a closed entry saying the mail was sent', async () => {
    const contractId = await contract(A, withMail)
    expect(await late(contractId, withMail, A)).toBe('sent')
    expect(await tasks(contractId)).toEqual([expect.objectContaining({
      company_id: A, customer_id: withMail, status: 'done', priority: 'normal', title: 'Sen ånger nekad: kunden har fått mejl',
      metadata: expect.objectContaining({ noticeState: 'sent' }),
    })])
    expect((await tasks(contractId))[0].resolved_at).not.toBeNull()
  })

  it('a mail that could not be queued leaves an open task, not a closed one', async () => {
    const contractId = await contract(A, withMail)
    sender.fail = 'company_email_sender_not_ready'
    expect(await late(contractId, withMail, A)).toBe('failed')
    expect(await tasks(contractId)).toEqual([expect.objectContaining({ status: 'open', priority: 'high', metadata: expect.objectContaining({ noticeState: 'failed' }) })])
  })

  it('repeated presses the same day give one task; the next day is a new task', async () => {
    const contractId = await contract(A, noMail)
    for (const at of ['2026-12-22T08:30:00Z', '2026-12-22T09:00:00Z', '2026-12-22T21:00:00Z']) await late(contractId, noMail, A, at)
    expect(await tasks(contractId)).toHaveLength(1)
    await late(contractId, noMail, A, '2026-12-23T08:30:00Z')
    expect((await tasks(contractId)).map((task) => (task.metadata as Row).attemptDay)).toEqual(['2026-12-22', '2026-12-23'])
  })

  it('company B\'s customer gets a task in company B only; company A has nothing for that contract', async () => {
    const contractB = await contract(B, noMailB)
    expect(await late(contractB, noMailB, B)).toBe('no_email')
    const rows = await tasks(contractB)
    expect(rows).toEqual([expect.objectContaining({ company_id: B, customer_id: noMailB, status: 'open' })])
    expect(rows.every((row) => row.company_id === B)).toBe(true)
    // Company A cannot reach B's contract at all: refused before any task.
    await expect(submitPortalWithdrawal({ companyId: A, customerIds: [noMailB], contractId: contractB, actorUserId: actor, now: new Date('2026-12-22T10:00:00Z') }))
      .rejects.toThrow('portal_withdrawal_contract_not_found')
    expect(await tasks(contractB)).toHaveLength(1)
  })

  it('the database refuses a task that names another company\'s customer, and a second task for the same contract and day', async () => {
    const contractB = await contract(B, noMailB)
    await expect(db().query(`INSERT INTO customer_operation_tasks (company_id, customer_id, task_type, title, metadata)
      VALUES ($1, $2, $3, 'x', $4)`, [A, noMailB, WITHDRAWAL_LATE_ATTEMPT_TASK_TYPE, JSON.stringify({ contractId: contractB, attemptDay: '2026-12-22' })]))
      .rejects.toThrow(/customer_operation_tasks_customer_company_fk/)
    const insert = () => db().query(`INSERT INTO customer_operation_tasks (company_id, customer_id, task_type, title, metadata)
      VALUES ($1, $2, $3, 'x', $4)`, [B, noMailB, WITHDRAWAL_LATE_ATTEMPT_TASK_TYPE, JSON.stringify({ contractId: contractB, attemptDay: '2026-12-30' })])
    await insert()
    await expect(insert()).rejects.toThrow(/customer_operation_tasks_withdrawal_late_attempt_uidx/)
  })

  it('the description names the contract, both days and what happened to the mail', () => {
    expect(withdrawalLateAttemptTaskDescription({ contractLabel: 'Rörligt elpris (AV-1)', lastWithdrawalDay: '2026-12-21', attemptDay: '2026-12-22', state: 'blocked' }))
      .toBe('Kunden försökte ångra avtalet Rörligt elpris (AV-1) i kundportalen 2026-12-22, efter att ångerrätten hade upphört (sista dag 2026-12-21). '
        + 'Försöket nekades och inget registrerades. Bolaget saknar kundtjänstuppgifter, så kunden fick inget mejl. Lägg in kundtjänstens uppgifter på bolagskortet och kontakta kunden.')
  })
})
