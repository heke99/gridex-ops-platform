// r4456: 6.3, NY.54, TR.08
// Väntelistan för mottagna meddelanden: bolagen turas om, två körningar tar aldrig samma, tidsbrist räknas inte.
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let db: PGlite
const seed = (sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const put = (items: { n: number; company: number; environment?: string; direction?: string }[]) => seed(items.map(own =>
  `insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload)
   values('${id(own.n)}','${id(own.company)}','${own.environment ?? 'production'}','${own.direction ?? 'inbound'}','edifact','PRODAT','Z03','received','prov')`).join(';'))
const call = <T>(sql: string, params: unknown[]) => db.transaction(async tx => {
  await tx.exec(`select set_config('request.jwt.claims','{"role":"service_role"}',true); set local role service_role`)
  return (await tx.query<{ r: T }>(sql, params)).rows[0].r
})
const claim = async (sources: number[], limit = 400, environment = 'production') => {
  const r = await call<{ token: string; sources: string[] }>('select gridex_claim_inbound_answers_v1($1,$2::uuid[],$3) r', [environment, sources.map(id), limit])
  return { token: r.token, sources: r.sources.map(own => Number(own.slice(-12))) }
}
const finish = (token: string, done: number[]) => call<number>('select gridex_finish_inbound_answers_v1($1,$2::uuid[]) r', [token, done.map(id)])
const pass = (time: string) => db.exec(`update gridex_inbound_answers.waiting set claimed_until=claimed_until-interval '${time}'`)

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await applyForwardMigration(db, '20270120673001_inbound_answers_waiting')
  await applyForwardMigration(db, '20270120679001_answers_in_arrival_order')
  await applyForwardMigration(db, '20270120680648_inbound_answer_queue_age')
}, 240_000)
afterAll(async () => { await db?.close() })
beforeEach(() => seed(`delete from gridex_inbound_answers.waiting; delete from ediel_messages; delete from companies;
  insert into companies(id,name,status) select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Prov '||n,'active' from generate_series(1,3) n`))

it('ett bolag med tusen meddelanden tränger inte undan de andra', async () => {
  const big = Array.from({ length: 1000 }, (_, n) => 1000 + n)
  await put([...big.map(n => ({ n, company: 1 })), { n: 1, company: 2 }, { n: 2, company: 2 }, { n: 3, company: 3 }])
  const { sources } = await claim([...big, 1, 2, 3], 10)
  expect(sources).toHaveLength(10)
  expect(sources.slice(0, 3).sort()).toEqual([1, 1000, 3])
  expect(sources).toContain(2)
})

it('två körningar tar aldrig samma meddelande, och det som inte hanns med tas direkt i nästa', async () => {
  await put([1, 2, 3, 4].map(n => ({ n, company: 1 })))
  const first = await claim([1, 2, 3])
  expect(first.sources).toEqual([1, 2, 3])
  expect((await claim([1, 2, 3, 4])).sources).toEqual([4])
  expect(await finish(first.token, [1])).toBe(2)
  // Många körningar utan tid är inget fel på meddelandet. Det väntar varken längre eller försvinner.
  for (let round = 0; round < 8; round += 1) {
    const next = await claim([])
    expect(next.sources).toEqual([2, 3])
    await finish(next.token, [])
  }
  const last = await claim([])
  expect(await finish(last.token, [2, 3])).toBe(0)
  expect((await claim([])).sources).toEqual([])
})

it('en avbruten körning låser inget för alltid, och ett meddelande som avbryter varje körning lämnar listan', async () => {
  await put([{ n: 1, company: 1 }])
  const old = await claim([1])
  expect((await claim([])).sources).toEqual([])
  for (let round = 0; round < 4; round += 1) {
    await pass('6 minutes')
    expect((await claim([])).sources).toEqual([1])
  }
  // Den avbrutna körningen kan inte släppa eller avsluta det som en annan har tagit.
  expect(await finish(old.token, [1])).toBe(0)
  await pass('6 minutes')
  expect((await claim([])).sources).toEqual([])
  // Brevlådans omtag hämtar det igen.
  expect((await claim([1])).sources).toEqual([1])
})

it('filer från samma hämtning besvaras i den ordning de kom, oavsett id', async () => {
  await put([{ n: 1, company: 1 }, { n: 2, company: 2 }, { n: 3, company: 1 }, { n: 4, company: 1 }])
  await seed([[3, 1], [2, 2], [4, 3], [1, 4]].map(([n, minute]) => `update ediel_messages set message_received_at='2027-07-05T10:0${minute}:00Z' where id='${id(n)}'`).join(';'))
  expect((await claim([1, 2, 3, 4])).sources).toEqual([3, 2, 4, 1])
})

it('miljö och riktning hålls isär, och bara tjänsten får använda listan', async () => {
  await put([{ n: 1, company: 1, environment: 'test' }, { n: 2, company: 1, direction: 'outbound' }, { n: 3, company: 1 }])
  expect((await claim([1, 2, 3])).sources).toEqual([3])
  expect((await claim([1, 2, 3], 400, 'test')).sources).toEqual([1])
  await expect(db.transaction(async tx => {
    await tx.exec('set local role authenticated')
    await tx.query(`select gridex_claim_inbound_answers_v1('production','{}',1)`)
  })).rejects.toThrow(/permission denied/)
})

it('räknar även reserverade svar från mottagningen, utan att blanda miljöer', async () => {
  await put([{ n: 71, company: 1 }, { n: 72, company: 2, environment: 'test' }])
  await seed("update ediel_messages set message_received_at=now()-interval '12 minutes' where id='"+id(71)+"'")
  await claim([71])
  await claim([72], 400, 'test')
  const snapshot = await call<{waiting: number; oldestSeconds: number; sources: string[]}>(
    "select gridex_claim_inbound_answers_v1('production','{}',400) r", [])
  expect(snapshot).toMatchObject({ waiting: 1, sources: [] })
  expect(snapshot.oldestSeconds).toBeGreaterThanOrEqual(720)
  expect(snapshot.oldestSeconds).toBeLessThan(780)
})
