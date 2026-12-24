// r4456: 14.5, TR.12, TR.15
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'

const id = (n: number) => `14500000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companies = [id(1), id(2), id(3)]
let db: PGlite

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await db.exec(`set session_replication_role=replica;
    ${companies.map((company,n) => `
      insert into companies(id,name,status) values('${company}','Bolag ${n}','active');
      insert into gridex_ediel_outbox_batches.runs(id,actor_user_id,environment)
        values('${id(10+n)}','${id(4)}','production');
      insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,rule_profile_version_id,rule_pack_checksum)
        values('${id(20+n)}','${company}','production','outbound','edifact','PRODAT','Z03','queued','synthetic','${id(7)}','synthetic');
      insert into ediel_outbox(id,company_id,ediel_message_id,status,priority,lock_key,message_family,environment)
        values('${id(30+n)}','${company}','${id(20+n)}','queued',${50+n},'k${n}','PRODAT','production');`).join('')}
    set session_replication_role=origin;`)
}, 180_000)
afterAll(async () => { await db?.close() })

it('överlapp ger ingen andra ägare och den gamla ägaren kan inte släppa nästa lås', async () => {
  for (const company of companies) {
    const key = 'recovery-' + company
    const acquire = async (token: string) => (await db.query<{ok:boolean}>(
      'select gridex_acquire_automation_lock($1,$2,$3,3600) ok', [key,token,company])).rows[0].ok
    expect(await acquire(id(50))).toBe(true)
    expect(await acquire(id(51))).toBe(false)
    await db.query("update automation_locks set locked_at=now()-interval '6 hours',expires_at=now()-interval '5 hours' where company_id=$1 and lock_key=$2",[company,key])
    expect(await acquire(id(51))).toBe(true)
    expect((await db.query('select gridex_release_automation_lock($1,$2) ok',[key,id(50)])).rows).toEqual([{ok:false}])
    expect(await acquire(id(52))).toBe(false)
  }
})

it('avbruten transaktion, överlapp efter fem minuter och sex timmars bortfall bevarar varje försök', async () => {
  type Result = {items: {id:string;current_send_attempt_id:string}[] | null; staleTransitionCount:number}
  const claim = (run: number, interrupt=false) => db.transaction(async tx => {
    await tx.exec('set local role service_role')
    const { rows } = await tx.query<{result:Result}>('select gridex_claim_ediel_outbox_batch_v1($1,$2) result',[id(10+run),'worker'+run])
    if (interrupt) throw Error('avbrott')
    return rows[0].result
  })
  const age = (duration:string) => db.exec(`set session_replication_role=replica;
    update ediel_outbox set locked_at=now()-interval '${duration}' where status='sending';
    set session_replication_role=origin;`)
  await expect(claim(0,true)).rejects.toThrow('avbrott')
  const first = await claim(0)
  expect(first.items?.map(i=>i.id)).toEqual([id(30)])
  await age('5 minutes')
  const next = await claim(1)
  expect(next.items?.map(i=>i.id)).toEqual([id(31)])
  await age('6 hours')
  const resumed = await claim(2)
  expect(resumed.items?.map(i=>i.id)).toEqual([id(32)])
  expect(resumed.staleTransitionCount).toBe(2)
  expect((await claim(2)).items ?? []).toHaveLength(0)
  const {rows} = await db.query('select company_id,status,send_attempt_count,current_send_attempt_id from ediel_outbox order by id')
  expect(rows).toEqual([first,next,resumed].map((r,n)=>({
    company_id:companies[n],status:n<2?'delivery_uncertain':'sending',
    send_attempt_count:1,current_send_attempt_id:r.items![0].current_send_attempt_id,
  })))
})
