import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants, selectAs } from './helpers/twoTenantNativeSql'
import { aiMessageColumns, requestMessageColumns, switchMessageColumns } from '@/lib/ediel/sessionMessageColumns'

const projection = () => {
  const sources = readdirSync('supabase/migrations').filter(name => /^\d{14}_ediel_message_session_metadata\.sql$/.test(name))
  expect(sources).toHaveLength(1)
  return readFileSync('supabase/migrations/' + sources[0], 'utf8')
}

it('keeps session metadata behind RLS and originals on the server', async () => {
  const db = await createFullCanonicalDatabase()
  try {
    const id = (n: number) => '7d000000-0000-4000-8000-00000000000' + n
    const [companyA, companyB, adminA, adminB] = [1, 2, 3, 4].map(id)
    await seedTwoTenants(db, { companyA, companyB, adminA, adminB })
    await db.exec('alter role service_role with bypassrls; grant usage on schema auth to authenticated; grant usage on schema extensions to service_role')
    await db.exec('set session_replication_role=replica; alter table public.ediel_messages disable trigger user')
    await db.query(`insert into public.ediel_messages(company_id, direction, message_family, message_code, external_reference, raw_payload)
      values ($1,'inbound','PRODAT','Z04','A','TEST A'), ($2,'inbound','PRODAT','Z04','B','TEST B')`, [companyA, companyB])
    await db.exec('alter table public.ediel_messages enable trigger user; set session_replication_role=origin')
    const policies = async () => (await db.query("select * from pg_policies where schemaname='public' and tablename='ediel_messages' order by policyname")).rows
    const before = await policies()
    const change = projection()
    await db.exec(change)
    await db.exec(change)
    expect(await policies()).toEqual(before)
    expect((await db.query(`select has_any_column_privilege('anon','public.ediel_messages','select') as anonymous,
      has_table_privilege('authenticated','public.ediel_messages','select') as full_read,
      has_table_privilege('service_role','public.ediel_messages','select') as server_read`)).rows)
      .toEqual([{ anonymous: false, full_read: false, server_read: true }])
    const session = (userId: string, sql: string) => selectAs(db, { role: 'authenticated', userId }, sql)
    for (const [user, reference] of [[adminA, 'A'], [adminB, 'B']]) {
      for (const fields of [switchMessageColumns, requestMessageColumns, aiMessageColumns,
        'external_reference,customer_id,site_id,metering_point_id,switch_request_id,grid_owner_data_request_id,grid_owner_information_request_id,outbound_request_id',
        'external_reference,environment,communication_route_id,related_message_id,receiver_email,correlation_reference,sender_sub_address,receiver_sub_address,ack_outcome',
        'external_reference,process_type,test_flag,status,updated_at,contrl_status,aperak_status,ack_due_at']) {
        const { data, error } = await session(user, 'select ' + fields + ' from public.ediel_messages')
        expect(error).toBeNull()
        expect(data).toEqual([expect.objectContaining({ external_reference: reference })])
      }
      for (const field of ['*', 'raw_payload', 'parsed_payload', 'metadata', 'routing_snapshot', 'validation_report', 'execution_context_snapshot']) {
        expect((await session(user, 'select ' + field + ' from public.ediel_messages')).error?.code).toBe('42501')
      }
      const summary = await session(user, 'select total_messages::integer from public.gridex_ediel_message_summary(null)')
      expect(summary).toEqual({ data: [{ total_messages: 1 }], error: null })
    }
    const server = await selectAs(db, { role: 'service_role' }, 'select raw_payload from public.ediel_messages order by external_reference')
    expect(server).toEqual({ data: [{ raw_payload: 'TEST A' }, { raw_payload: 'TEST B' }], error: null })
  } finally { await db.close() }
}, 180_000)
