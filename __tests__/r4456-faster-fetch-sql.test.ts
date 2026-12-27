// 25.31: snabbare urval ska ge exakt samma svar som förut.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const ADMIT = "'public.ediel_admit_unattributed_technical_source_v1(uuid,uuid,uuid,text,text)'::regprocedure"
const unb = (sender: string, receiver: string, ref: string, tail = '++23-DGI-E66-S') => `UNB+UNOC:3+${sender}+${receiver}+260705:1159+${ref}${tail}'`
// Varje fil jämförs med varje annan. Här finns alla former där huvudet inte går att läsa ur indexet.
const wires = [
  unb('11111:14', '22222:14', 'REF1'), unb('11111:14', '22222:14', 'REF1', '++23-DGI-E66-S++++1'), unb('11111:14', '22222:14', 'REF2'),
  unb('11111:14', '33333:14', 'REF1'), unb('11111:14:SUB', '22222:14', 'REF1'), unb('11111:14', '22222:14', 'REF1', ''),
  unb('11111:14', '22222:14', 'REF1', '++23-DDQ-PRODAT'), unb('11111:14', '22222:14', 'ABCDEFGHIJKLMN'), unb('11111:14', '22222:14', 'ABCDEFGHIJKLMNO'),
  unb('11111:14', '22222:14', 'RE?+F1'), unb('11111:14', '22222:14', 'RE-F1'),
  `UNA:+.? '${unb('11111:14', '22222:14', 'REF1')}`, `UNA:+.? '\r\n${unb('11111:14', '22222:14', 'REF1')}`,
  `UNA:*.? '${unb('11111:14', '22222:14', 'REF1').replaceAll('+', '*')}`, `UNA:+.! '${unb('11111:14', '22222:14', 'REF1')}`, `UNA:+.? ~${unb('11111:14', '22222:14', 'REF1').replaceAll("'", '~')}`,
  unb('11111:14', '22222:14', 'REF1').replace('2222', '22\r\n22'), unb('11111:14', '22222:14', 'RE?F1'),
].map(header => {
  const end = header.endsWith('~') ? '~' : "'", plus = header.includes('*') ? '*' : '+', ref = /[+*](RE[^+*'~]*|RE\?\+F1|ABC\w*)/.exec(header)![1]
  return `${header}UNH${plus}1${plus}UTILTS:D:02B:UN:E5SE1B${end}UNT${plus}2${plus}1${end}UNZ${plus}1${plus}${ref}${end}`
})

/** Själva villkoret i funktionen, med det nya filens huvud i $1. */
async function duplicateCheck(db: PGlite): Promise<string> {
  const { rows } = await db.query<{ prosrc: string }>(`select prosrc from pg_proc where oid=${ADMIT}`)
  const text = /IF NOT repeated AND (EXISTS\([\s\S]*?)\) THEN\s+RAISE EXCEPTION 'ediel_technical_intake_physical_original_exists'/.exec(rows[0].prosrc)![1] + ')'
  return `select ${text.replaceAll(/\bm\.id\b/g, "'00000000-0000-4000-8000-000000000001'::uuid").replaceAll(/\benv\b/g, 'input.env')} hit from (select gridex_ediel_technical_ack.envelope($1::text) env) input`
}

describe('kontrollen av att filen redan finns', () => {
  let db: PGlite, before: string, after: string
  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    before = await duplicateCheck(db)
    await applyForwardMigration(db, '20270120671001_faster_background_fetching')
    after = await duplicateCheck(db)
  }, 240_000)
  afterAll(() => db?.close())

  it('svarar lika för varje par av filer', async () => {
    let hits = 0
    for (const [stored, wire] of wires.entries()) {
      await db.exec('begin; set local session_replication_role=replica')
      await db.query(`insert into public.ediel_messages(environment,direction,message_standard,message_family,message_code,status,raw_payload,inbound_email_message_id)
        values('production','inbound','edifact','UTILTS','E66','received',$1,gen_random_uuid())`, [wire])
      for (const [incoming, candidate] of wires.entries()) {
        const run = (sql: string) => db.query<{ hit: boolean }>(sql, [candidate]).then(result => result.rows[0].hit)
        await db.exec('savepoint pair')
        const old = await run(before).catch(() => 'error'); await db.exec('rollback to pair')
        const now = await run(after).catch(() => 'error'); await db.exec('rollback to pair')
        expect(now, `${stored}/${incoming}`).toBe(old)
        if (now === true) hits += 1
      }
      await db.exec('rollback')
    }
    // Utan träffar vore jämförelsen tom: varje fil med läsbart huvud ska minst hitta sig själv.
    expect(hits).toBeGreaterThan(wires.length)
  }, 240_000)

  it('leveranser utan inträffad start ger samma svar utan lås', async () => {
    await db.exec('begin')
    const { rows } = await db.query<{ answer: unknown }>("select gridex_received_sources.advance_supply_before_normal_switch_v1(null,gen_random_uuid(),10) answer")
    expect(rows[0].answer).toEqual({ updated: 0 })
    const locks = await db.query<{ count: number }>("select count(*)::int from pg_locks where mode='ShareLock' and relation='auth.users'::regclass")
    expect(locks.rows[0].count).toBe(0)
    await db.exec('rollback')
  })

  it('bevakningslistan får bara läsas av bakgrundstjänsten', async () => {
    const { rows } = await db.query("select r role, has_function_privilege(r,'public.gridex_ediel_expectation_scopes_v1(uuid[])','execute') allowed from unnest(array['anon','authenticated','service_role']) r")
    expect(rows).toEqual([{ role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }, { role: 'service_role', allowed: true }])
  })
})
