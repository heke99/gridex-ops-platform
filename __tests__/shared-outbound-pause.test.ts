import { seedCaptureCatalogs } from './helpers/captureCatalogs'
import { applyForwardMigration } from './helpers/forwardMigration'
import { it, expect, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { assertOutboundAllowed } from '@/lib/platform/outboundFreeze'

const fake = vi.hoisted(() => ({ rpc: vi.fn(), company: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: fake.rpc, from: () => ({
  select: () => ({ eq: () => ({ maybeSingle: fake.company }) }),
}) } }))

it.each(['invoice_export','manual_email','customer_email','webhook','ediel'] as const)('respekterar båda stoppen för %s', async channel => {
  const trySend = () => assertOutboundAllowed({ companyId: 'company', channel })
  fake.company.mockResolvedValue({data:{status:'active'}})
  for (const data of [true, null]) {
    fake.rpc.mockResolvedValue({data})
    await expect(trySend()).rejects.toMatchObject({code:'outbound_frozen'})
  }
  fake.rpc.mockResolvedValue({data:false,error:{message:'unavailable'}})
  await expect(trySend()).rejects.toMatchObject({code:'outbound_frozen'})
  fake.rpc.mockResolvedValue({data:false})
  await expect(trySend()).resolves.toBeUndefined()
  fake.company.mockResolvedValue({data:{status:'active',outbound_frozen_channels:[channel]}})
  await expect(trySend()).rejects.toMatchObject({code:'outbound_frozen'})
})

it('bevarar mejlspärren, nekar gamla beslut och skriver historik i samma transaktion', async () => {
  const db = await createFullCanonicalDatabase()
  const actor = '62000000-0000-4000-8000-000000000001'
  const other = '62000000-0000-4000-8000-000000000002'
  try {
    await seedCaptureCatalogs(db)
    await db.exec(`insert into auth.users(id,email) values ('${actor}','one@example.invalid'),('${other}','two@example.invalid');
      insert into public.user_profiles(id,user_status) values ('${actor}','active'),('${other}','active')
      on conflict (id) do update set user_status='active';
      insert into public.admin_users(user_id,role) values ('${actor}','super_admin'),('${other}','platform_admin');
      insert into public.platform_outbound_state(id,globally_frozen,frozen_channels) values(true,true,array['ediel'])
      on conflict (id) do update set globally_frozen=true, frozen_channels=array['ediel'];`)
    const mail = async () => (await db.query('select * from public.platform_outbound_state')).rows
    await db.exec(`insert into public.companies(id,name,status,lifecycle_status,is_active)
      values ('${other}','Lokalt bolag','onboarding','onboarding',true)`)
    const decision = async (op: string) => (await db.query(
      'select allowed,reason_code from public.canonical_tenant_operation_decision($1,$2)', [other,op])).rows[0]
    const before = await mail()
    const denied = await decision('email.send')
    const allowed = await decision('ediel.response.send')
    expect(allowed).toMatchObject({ allowed:true })
    expect(denied).toMatchObject({ allowed:false })
    await applyForwardMigration(db,'20270120680658_shared_outbound_pause.sql')
    await applyForwardMigration(db,'20270120680665_mail_pause_reason.sql')
    const status = async () => (await db.query('select public.gridex_outbound_paused_v1() as paused')).rows[0]
    expect(await status()).toEqual({paused:false})
    expect(await decision('ediel.response.send')).toEqual(allowed)
    const login = async (id:string) => db.exec(`reset role; set "request.jwt.claims"='{"sub":"${id}","role":"authenticated"}'; set role authenticated;`)
    const press = (stop:boolean, rev:number, reason='Kontroll', confirm=true) =>
      db.query('select public.gridex_set_outbound_pause_v1($1,$2,$3,$4)',[stop,rev,confirm,reason])
    await login(other)
    await expect(db.query('select public.gridex_outbound_pause_view_v1()')).rejects.toThrow('superadmin_required')
    await expect(press(true,0)).rejects.toThrow('superadmin_required')
    await login(actor)
    await expect(press(true,0,'   ')).rejects.toThrow('confirmation_required')
    await expect(press(true,0,'Prov',false)).rejects.toThrow('confirmation_required')
    await press(true,0)
    await expect(press(false,0)).rejects.toThrow('state_changed')
    await db.exec('reset role')
    expect(await status()).toEqual({paused:true})
    expect(await decision('ediel.response.send')).toEqual({allowed:false,reason_code:'platform_outbound_paused'})
    expect(await decision('email.send')).toEqual(denied)
    expect(await decision('invitation.accept')).toMatchObject({allowed:true})
    await login(actor)
    await press(false,1)
    const result = await db.query<{n:number}>("select jsonb_array_length(public.gridex_outbound_pause_view_v1()->'history') n")
    expect(result.rows[0].n).toBe(2)
    await db.exec('reset role')
    expect(await mail()).toEqual(before)
    expect(await decision('ediel.response.send')).toEqual(allowed)
    expect(await decision('email.send')).toEqual(denied)
    expect(await status()).toEqual({paused:false})
    await db.exec('delete from gridex_outbound_pause.state')
    expect(await status()).toEqual({paused:true})
  } catch (error) {
    if (error instanceof Error && 'where' in error) throw Error(error.message+' '+String(error.where))
    throw error
  } finally { await db.close() }
},180_000)
