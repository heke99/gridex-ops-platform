// r4456: 12.6b
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { cancelEdielMessageAction } from '@/app/admin/ediel/actions'
import detail from '@/app/admin/ediel/messages/[id]/page'

const stack = createNativeRestStack()
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
const key = (n: number) => `aaa12600-0000-4000-8000-${String(n).padStart(12, '0')}`
const operator = key(99)
const cases = ['sent', 'queued', 'dispatching'].map((status,i) => ({ status, company:key(i), id:key(i+10) }))

beforeAll(async () => {
  await stack.start(async db => {
    await db.exec(readFileSync('supabase/migrations/20270120565001_cancelled_prodat_outbox.sql', 'utf8'))
    await db.exec(`set session_replication_role=replica;
      insert into auth.users(id,email_confirmed_at) values ('${operator}',now());
      insert into user_profiles(id,user_status) values ('${operator}','active');
      insert into admin_users(user_id,role,is_active) values ('${operator}','platform_admin',true);`)
    for (const {company,id,status} of cases) {
      await db.exec(`insert into companies(id,name,status,lifecycle_status,is_active) values ('${company}','Test','active','active',true);
        insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
          values ('${company}','${operator}','admin','active',true,now());
        insert into ediel_messages(id,company_id,direction,message_standard,message_family,message_code,environment,status,
          rule_profile_version_id,rule_pack_checksum,canonical_rule_pack_id,communication_route_id,route_profile_id,application_reference,source_operation_id)
          values ('${id}','${company}','outbound','edifact','PRODAT','Z03','production','${status}',
          gen_random_uuid(),repeat('a',64),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'23-DDQ-PRODAT','${id}');`)
      if (status === 'queued') await db.exec(`insert into ediel_outbox(id,company_id,ediel_message_id,status,environment,lock_key,message_family,message_code)
        values (gen_random_uuid(),'${company}','${id}','delivery_uncertain','production','${id}','PRODAT','Z03');`)
    }
    await db.exec('set session_replication_role=origin')
  })
},120_000)
afterAll(() => stack.stop())

it.each(cases)('förklarar varför annulleringen stoppas vid $status utan att ändra status', async ({company,id}) => {
  stack.signIn(operator,company)
  const form = new FormData()
  form.set('edielMessageId',id)
  const url = `/admin/ediel/messages/${id}?cancellation=transport`
  await expect(cancelEdielMessageAction(form)).rejects.toMatchObject({digest: expect.stringContaining(url)})
  const page = async (cancellation?:string) => renderToStaticMarkup(await detail({
    params:Promise.resolve({id}),searchParams:Promise.resolve({cancellation}),
  }))
  const warning = 'Meddelandet kan redan ha skickats och går därför inte att annullera.'
  expect(await page('transport')).toContain(warning)
  expect(await page('ignored')).not.toContain(warning)
  expect(await page()).not.toContain(warning)
  expect((await stack.db().query('select id,status,company_id as company from ediel_messages order by id')).rows).toEqual(cases)
},60_000)
