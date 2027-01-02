// 110. De vanliga köfunktionerna, inklusive leverantörens adapter. Inget nätanrop.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { A, B, createAlarmMailDatabase, id, seed } from './helpers/alarmMailDatabase'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, dbDown: false, send: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: pgliteServiceClient(() => io.db, { fault: () => {
    if (io.dbDown) throw Object.assign(new Error('Databasen är otillgänglig'), { code: '08006' })
  } }),
}))
vi.mock('resend', () => ({ Resend: class { emails = { send: io.send } } }))

import { enqueueTenantEmail, processTenantEmailOutbox, sendTenantEmailNow } from '@/lib/email/emailOutbox'
import { toResendIdempotencyKey } from '@/lib/email/providers/resendProvider'

beforeAll(async () => {
  io.db = await createAlarmMailDatabase(['20270120679289_first_z03_owner_consent','20270120679294_first_mail_gate',
    '20270120680050_first_mail_approval_page','20270120680051_first_send_owner_assignment','20270120680052_first_mail_never_stuck'])
  // Två verksamma bolag där ägaren redan godkänt och fått kvitto på första kundmejlet.
  await seed(io.db, `update companies set operating_environment='production', is_active=true, is_paused=false, outbound_frozen=false;
    insert into platform_outbound_state(id,globally_frozen) values(true,false) on conflict(id) do update set globally_frozen=false;
    insert into gridex_first_mail.decisions(company_id,channel,purpose,outbox_id,actor_id,binding_id,basis,accepted_at)
      select id,'customer_email','customer_message',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),sha256('prov'::bytea),now()
      from companies where id in ('${A}','${B}');
    insert into customers(id,company_id,status,customer_type,customer_number,full_name,email) values
      ${[A,B,A,B].map((c,i)=>`('${id(500+i)}','${c}','active','private','K-${i}','Prov','kund${i}@example.invalid')`).join(',')}`)
}, 180_000)
afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  io.dbDown = false
  io.send.mockReset()
  await io.db.exec('delete from tenant_email_outbox')
})
afterAll(async () => { await io.db?.close() })

const minute = 60_000
const run = () => processTenantEmailOutbox({ limit: 2 })
const queue = async () => (await io.db.query<{ id: string; company_id: string; status: string; to_email: string; provider_idempotency_key: string; attempts: number }>(`select id,company_id,status,to_email,provider_idempotency_key,attempts
  from tenant_email_outbox order by to_email`)).rows
async function prepare() {
  vi.stubEnv('VERCEL_ENV','production')
  vi.stubEnv('EMAIL_PROVIDER','resend')
  vi.stubEnv('RESEND_API_KEY','local-only')
  vi.useFakeTimers({ toFake: ['Date'], now: new Date() })
  const expected = []
  for (const [i, companyId] of [A,B,A,B].entries()) {
    const to = `kund${i}@example.invalid`
    const row = await enqueueTenantEmail({ companyId, customerId:id(500+i), emailType:'customer_message', from:'prov@example.invalid',
      to, subject:'Leveransprov', html:'<p>Prov</p>', delayMinutes:i })
    expected.push({ id:row.id, company_id:companyId, to_email:to, provider_idempotency_key:`tenant-email:${companyId}:${row.id}` })
  }
  io.send.mockImplementation(async (_mail, options) => ({ data: { id: options.idempotencyKey }, error:null }))
  return expected
}

for (const dependency of ['databas', 'mejl'] as const) {
  it.each([5,120,1440])(`${dependency} borta i %i minuter. Två bolag, två omgångar och ett tomt omprov`, async duration => {
    const expected = await prepare()
    const start = Date.now()
    const advance = (minutes: number) => vi.setSystemTime(start + minutes * minute)
    // Bevisat stopp före första externa anropet. Ett oklart leveransbesked är ett eget fall.
    io.dbDown = dependency === 'databas'
    if (dependency === 'mejl') vi.stubEnv('RESEND_API_KEY', '')
    const warnings = vi.spyOn(console,'warn').mockImplementation(() => undefined)
    for (let elapsed = 0; elapsed < duration; elapsed += 5) {
      advance(elapsed)
      if (io.dbDown) await expect(run()).rejects.toMatchObject({code:'08006'})
      else expect(await run()).toMatchObject({ sent:0, failed:0 })
    }
    warnings.mockRestore()
    expect(io.send).not.toHaveBeenCalled()
    expect(await queue()).toEqual(expected.map(row => ({...row,status:'queued',attempts:0})))
    io.dbDown = false
    vi.stubEnv('RESEND_API_KEY','local-only')
    const sent = []
    for (let elapsed = duration; elapsed <= duration + 15; elapsed += 5) {
      advance(elapsed)
      sent.push((await run()).sent)
    }
    expect(sent.filter(Boolean)).toEqual([2,2])
    expect(sent.at(-1)).toBe(0)
    expect(await queue()).toEqual(expected.map(row => ({...row,status:'sent',attempts:0})))
    expect(io.send.mock.calls.map(([mail,options])=>[mail.to,options.idempotencyKey]).sort())
      .toEqual(expected.map(row=>[row.to_email,toResendIdempotencyKey(row.provider_idempotency_key)]))
    console.info(dependency, duration, 'minuter, leveranser från återstart var femte minut', sent)
  }, 180_000)
}

it.each([5,120,1440])('mejltjänsten svarar 503 i %i minuter. Samma nyckel, avstämning före manuell återstart', async duration => {
  const expected = await prepare()
  const start = Date.now()
  const receipts: string[] = []
  vi.spyOn(console,'warn').mockImplementation(() => undefined)
  io.send.mockImplementation(async (_mail, { idempotencyKey }) => {
    if (Date.now() < start + duration * minute) return {data:null,error:{statusCode:503,name:'application_error',message:'Otillgänglig'}}
    receipts.push(idempotencyKey)
    return {data:{id:idempotencyKey},error:null}
  })
  for (let elapsed = 0; elapsed < duration; elapsed += 5) {
    vi.setSystemTime(start + elapsed * minute)
    expect((await run()).sent).toBe(0)
  }
  expect(receipts).toEqual([])
  expect(io.send).toHaveBeenCalled()
  const attempts = io.send.mock.calls.length
  const completed = []
  // Fyra misslyckade anrop ger en timmes väntetid. Kontrollen fortsätter även efter sista kvittot.
  for (let elapsed = 0; elapsed <= 65; elapsed += 5) {
    vi.setSystemTime(start + (duration + elapsed) * minute)
    if ((await run()).sent) completed.push(elapsed)
  }
  if (duration === 1440) {
    // Alla automatiska försök är använda. Leverantörens liggare måste läsas separat.
    expect(await queue()).toEqual(expected.map(row=>({...row,status:'failed',attempts:5})))
    expect(io.send).toHaveBeenCalledTimes(attempts)
    for (const row of expected) {
      expect(receipts).not.toContain(toResendIdempotencyKey(row.provider_idempotency_key))
      expect(await sendTenantEmailNow(row.id)).toMatchObject({ok:true})
      expect(await sendTenantEmailNow(row.id)).toMatchObject({ok:true})
    }
  }
  expect((await run()).claimed).toBe(0)
  expect((await queue()).map(row=>row.status)).toEqual(expected.map(()=>'sent'))
  expect(receipts.sort()).toEqual(expected.map(row=>toResendIdempotencyKey(row.provider_idempotency_key)).sort())
  for (const [mail,options] of io.send.mock.calls) {
    const row = expected.find(entry=>entry.to_email===mail.to)!
    expect(options.idempotencyKey).toBe(toResendIdempotencyKey(row.provider_idempotency_key))
  }
  console.info('503',duration,'minuter, anrop utan kvitto',attempts,'automatisk leverans efter minuter',completed)
}, 180_000)

it.each([5,120,1440])('databasen faller precis när leverantören tagit emot mejlet. Inget omskick efter %i minuter', async duration => {
  const expected = await prepare()
  const start = Date.now()
  io.send.mockImplementationOnce(async () => {
    io.dbDown = true
    return {data:{id:'local-accepted'},error:null}
  })
  const interrupted = await run()
  expect(interrupted.errors).toHaveLength(1)
  expect(io.send).toHaveBeenCalledTimes(1)
  io.dbDown = false
  for (const elapsed of [duration,duration+5,duration+20]) {
    vi.setSystemTime(start + elapsed * minute)
    await run()
  }
  expect(await queue()).toEqual(expected.map((row,i)=>({...row,status:i===0?'delivery_uncertain':'sent',attempts:0})))
  expect(await sendTenantEmailNow(expected[0].id)).toMatchObject({ok:false})
  expect(io.send.mock.calls.map(([mail])=>mail.to).sort()).toEqual(expected.map(row=>row.to_email))
}, 90_000)

it('upprepar alla kontroller efter stoppet och skickar aldrig till en gammal kundadress', async () => {
  const expected = await prepare()
  const start = Date.now()
  vi.stubEnv('RESEND_API_KEY','')
  expect(await run()).toMatchObject({claimed:1,retried:1,sent:0})
  expect(await run()).toMatchObject({claimed:0})
  await seed(io.db,`update customers set email='ny@example.invalid' where id='${id(500)}' and company_id='${A}'`)
  vi.stubEnv('RESEND_API_KEY','local-only')
  vi.setSystemTime(start + 5 * minute)
  await run()
  await run()
  expect(io.send.mock.calls.map(([mail])=>mail.to).sort()).toEqual(expected.slice(1).map(row=>row.to_email))
  expect((await queue())[0]).toMatchObject({status:'blocked_tenant_state',attempts:0})
}, 90_000)
