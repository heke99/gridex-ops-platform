// Avbryt och skicka igen mot databasens riktiga tabeller, kontroller och triggrar, för båda köerna.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { applyPendingMigrations, createIsolationDatabase } from './helpers/companyIsolationDatabase'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { COMPANY, PLATFORM_ADMIN, type SeedGraph } from './helpers/twoCompanySeedGraph'

let db: PGlite, graph: SeedGraph
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyPendingMigrations(db)
  graph = await createIsolationDatabase(db)
}, 600_000)
afterAll(async () => { await db?.close() })

const asSupport = async (sql: string, values: unknown[] = []) => {
  await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: PLATFORM_ADMIN, role: 'authenticated' })])
  await db.exec('set local role authenticated')
  try { return (await db.query<{ v: unknown }>(sql, values)).rows[0].v } finally { await db.exec('reset role').catch(() => undefined) }
}
it.each([['customer_email', 'tenant_email_outbox'], ['manual_email', 'manual_email_outbox']] as const)('%s: listas, läggs i kö igen, avbryts och loggas', async (channel, table) => {
  const id = graph.value(table, 'A'), other = graph.value(table, 'B')
  await db.exec('begin')
  try {
    await db.exec('set local session_replication_role=replica')
    await db.query(`update public.${table} set status='blocked_tenant_state',blocked_reason='mail_sender_not_approved',attempts=0,sent_at=null,provider_message_id=null,
      delivery_uncertain_at=null,delivery_review_id=null${table === 'tenant_email_outbox' ? ",email_type='contract.confirmation_sent'" : ''}`)
    await db.exec('set local session_replication_role=origin')
    const list = await asSupport('select public.gridex_stopped_mail_v1() v') as { mails: { id: string; canRetry: boolean }[] }
    expect(list.mails).toEqual(expect.arrayContaining([expect.objectContaining({ id, reason: 'mail_sender_not_approved', canRetry: true, canCancel: true })]))
    expect(await asSupport('select public.gridex_retry_stopped_mail_v1($1,$2,$3,true) v', [COMPANY.A, channel, id])).toBe('queued')
    expect(await asSupport('select public.gridex_cancel_mail_v1($1,$2,$3,true) v', [COMPANY.A, channel, id])).toBe('cancelled')
    expect((await db.query(`select id,status from public.${table} where id=any($1) order by id=$2 desc`, [[id, other], id])).rows)
      .toEqual([{ id, status: channel === 'manual_email' ? 'failed' : 'cancelled' }, { id: other, status: 'blocked_tenant_state' }])
    expect((await db.query('select action from public.audit_logs where company_id=$1 and entity_id=$2 and action in ($3,$4) order by action', [COMPANY.A, id, 'mail_cancelled', 'mail_retried'])).rows).toEqual([{ action: 'mail_cancelled' }, { action: 'mail_retried' }])
  } finally { await db.exec('rollback') }
})
