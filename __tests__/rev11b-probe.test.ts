// @ts-nocheck
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, describe, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
const io = vi.hoisted(() => ({ db: null as unknown as PGlite }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
import { getCompanyNewBusinessDecision, assertCompanyNewBusinessAllowed } from '@/lib/tenant/newBusinessGate'
import { GRIDEX, CLIENT_A, CLIENT_B, approve, approveFully, begin, createNewBusinessDatabase, decide, decideMessage, message, register, rollback, seed, setGate, uid, saveSystem, refusal } from './helpers/newBusinessGateDatabase'
const lines: string[] = []
const log = (label: string, v: unknown) => { lines.push(`${label} => ${JSON.stringify(v)}`) }
const short = (d: any) => [d.outcome, d.proceed ? 'JA' : 'nej', d.enforced ? 'på' : 'av', d.status, d.reasonCode, d.variant, d.messageCode].join('/')
beforeAll(async () => { io.db = await createNewBusinessDatabase() }, 300_000)
afterAll(async () => { await io.db.close() })
beforeEach(() => begin(io.db)); afterEach(() => rollback(io.db))
const ask = async (label: string, input: any) => { try { log(label, short(await getCompanyNewBusinessDecision(input))) } catch (e) { log(label, { throws: (e as Error).message ?? e }) } }
describe('probe', () => {
  it('felanvändning, spärren på, inget godkänt', async () => {
    await setGate(io.db, true, [GRIDEX, CLIENT_A, CLIENT_B])
    const b = { companyId: GRIDEX, actorRole: 'supplier' }
    await ask('Z03 L rätt', { ...b, action: 'ediel_send', message: { code: 'Z03', variant: 'L' } })
    await ask('kod Z03L', { ...b, action: 'ediel_send', message: { code: 'Z03L' } })
    await ask('kod Z08H', { ...b, action: 'ediel_send', message: { code: 'Z08H' } })
    await ask('kod " Z03"', { ...b, action: 'ediel_send', message: { code: ' Z03' } })
    await ask('kod z03 gemen', { ...b, action: 'ediel_send', message: { code: 'z03', variant: 'l' } })
    await ask('kod PRODAT', { ...b, action: 'ediel_send', message: { code: 'PRODAT' } })
    await ask('Z03 med messageFamily UTILTS', { ...b, action: 'ediel_send', messageFamily: 'UTILTS', message: { code: 'Z03', variant: 'L' } })
    await ask('contract_sign med message Z05', { ...b, action: 'contract_sign', message: { code: 'Z05' } })
    await ask('contract_sign message {code:""}', { ...b, action: 'contract_sign', message: { code: '' } })
    await ask('okänt bolag', { companyId: uid(999), actorRole: 'supplier', action: 'contract_sign' })
    await ask('ogiltigt bolag', { companyId: 'x', actorRole: 'supplier', action: 'contract_sign' })
    await ask('okänd action', { ...b, action: 'hittepå' })
    await ask('variant tom', { ...b, action: 'ediel_send', message: { code: 'Z03', variant: '' } })
    await ask('variant Z03C', { ...b, action: 'ediel_send', message: { code: 'Z03', variant: 'Z03C' } })
    await ask('variant okänd XX', { ...b, action: 'ediel_send', message: { code: 'Z08', variant: 'XX' } })
    await ask('Z08 LK', { ...b, action: 'ediel_send', message: { code: 'Z08', variant: 'LK' } })
    await ask('Z09 B okänd', { ...b, action: 'ediel_send', message: { code: 'Z09', variant: 'B' } })
    await ask('Z09 B false', { ...b, action: 'ediel_send', message: { code: 'Z09', variant: 'B', followsZ04d: false } })
    for (const [c, v] of [['Z03','L'],['Z03','LK'],['Z03','C'],['Z08','H'],['Z08','LK'],['Z09','B'],['Z09','D'],['Z09','E'],['Z09','F'],['Z09','G'],['Z13','V'],['Z13','VH'],['Z13','S'],['Z13',undefined],['Z18','V'],['Z18','S'],['Z18',undefined]] as const) await ask(`${c}${v ?? '-'}`, { ...b, action: 'ediel_send', message: { code: c, variant: v } })
  })
  it('UTILTS godkänd men inte PRODAT, contract_sign med fel meddelandetyp', async () => {
    await saveSystem(io.db, 'PRODAT'); await approveFully(io.db, [GRIDEX], 'UTILTS')
    await setGate(io.db, true, [GRIDEX, CLIENT_A, CLIENT_B])
    const b = { companyId: GRIDEX, actorRole: 'supplier' }
    await ask('contract_sign PRODAT', { ...b, action: 'contract_sign' })
    await ask('contract_sign messageFamily=UTILTS', { ...b, action: 'contract_sign', messageFamily: 'UTILTS' })
    await assertCompanyNewBusinessAllowed({ ...b, action: 'contract_sign', messageFamily: 'UTILTS' } as any).then((d) => log('assert UTILTS', short(d)), (e) => log('assert UTILTS', { throws: e.message }))
  })
  it('okänt bolag, spärren av', async () => { await ask('okänt bolag, av', { companyId: uid(999), actorRole: 'supplier', action: 'contract_sign' }) })
  it('meddelanden med fler ärenden och gallrad fil', async () => {
    const put = async (id: number, code: string, reasons: string[], extra: Record<string, string> = {}, point?: string, direction = 'outbound') => {
      const wire = `UNB+UNOC:3+54321:14+91101:14+261222:1200+I${id}++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+${code}+D${id}+9'${reasons.map((r, n) => `LIN+${n + 1}'CCI++Z13'CAV+${r}'`).join('')}UNT+4+1'UNZ+1+I${id}'`
      await seed(io.db, `insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,receiver_ediel_id,application_reference,raw_payload,metering_point_id,rule_profile_key)
        values ('${uid(id)}','${GRIDEX}','production','${direction}','edifact','PRODAT','${code}','91101','23-DDQ-PRODAT',${extra.raw === 'null' ? 'null' : `$w$${wire}$w$`},${point ? `'${point}'` : 'null'},${extra.profile ? `'${extra.profile}'` : 'null'})`)
      return short(await decideMessage(io.db, GRIDEX, uid(id)))
    }
    for (const [n, [c, r]] of ([['Z03',['Z22','Z24']],['Z03',['Z24','Z22']],['Z09',['Z27','Z70']],['Z09',['Z27','E34']],['Z08',['Z23','Z25']],['Z08',['Z23']],['Z13',['S17']],['Z13',['Z96']],['Z18',['Z96']],['Z09',['E34']],['Z09',['E64']],['Z09',['E32']]] as const).entries()) log(`fil ${c} ${r}`, await put(500 + n, c, [...r]))
    log('Z08 utan orsak i fil', await put(530, 'Z08', []))
    log('Z03 profil Z03:C utan fil', await put(531, 'Z03', [], { raw: 'null', profile: 'PRODAT:Z03:C:26.A' }))
    // Z04D med två objekt och utan kopplad mätpunkt, sedan Z09B med känd mätpunkt
    log('Z04D utan mätpunkt', await put(540, 'Z04', ['Z70'], {}, undefined, 'inbound'))
    log('Z09B med känd mätpunkt, Z04D okopplad', await put(541, 'Z09', ['Z27'], {}, uid(81)))
    log('Z04D mätpunkt 82, gallrad utan profil', await put(542, 'Z04', ['Z70'], { raw: 'null' }, uid(82), 'inbound'))
    log('Z09B mätpunkt 82', await put(543, 'Z09', ['Z27'], {}, uid(82)))
  })
  it('systembyte', async () => {
    await approveFully(io.db, [GRIDEX]); await saveSystem(io.db, 'PRODAT', 'Gridex OPS', '2.0')
    log('systembyte', await decide(io.db, GRIDEX))
    log('registrera utan TGT', short(await register(io.db, GRIDEX, { change: { systemVersion: '2.0', evidenceReference: 'nytt' } })))
    log('fel version', await refusal(io.db, () => register(io.db, GRIDEX, { change: { systemVersion: '1.0', evidenceReference: 'nytt2' } })))
  })
  it('egen subadress på aktörsinställningen', async () => {
    await seed(io.db, `insert into ediel_actor_settings(id,company_id,actor_name,actor_ediel_id,ediel_id,actor_role,environment,is_active) values ('${uid(700)}','${GRIDEX}','Gridex','54321','54321','electricity_supplier','production',true)`).catch((e) => log('seed actor_settings', e.message))
    await approveFully(io.db, [GRIDEX]); await setGate(io.db, true, [CLIENT_A, CLIENT_B, GRIDEX]).catch((e) => log('gate', e.message))
    log('före ändrad subadress', await decide(io.db, GRIDEX))
    await io.db.query(`update ediel_actor_settings set sender_subaddress_prodat='NYSUB',sender_subaddress='NYSUB',sender_sub_address='NYSUB' where id='${uid(700)}'`)
    log('uppdaterade rader', (await io.db.query(`select sender_subaddress_prodat from ediel_actor_settings where id='${uid(700)}'`)).rows)
    log('efter ändrad subadress', await decide(io.db, GRIDEX))
    log('händelser', (await io.db.query(`select source_type from ediel_retest_invalidations where company_id='${GRIDEX}'`)).rows)
  })
  it('bevis med subadress som bara finns på aktörsinställning och rutt', async () => {
    await saveSystem(io.db, 'PRODAT')
    await register(io.db, GRIDEX, { change: { unbEdielId: '54321:SUB' } }).then((d) => log('registrerat med subadress', d), (e) => log('registrerat med subadress', { throws: e.message, detail: e.detail }))
    void approve
  })
  it('ny rutt med annan subadress ersätter den gamla', async () => {
    const cols = `company_id,environment,is_enabled,message_family,sender_ediel_id,sender_subaddress,sender_sub_address`
    await seed(io.db, `insert into ediel_route_profiles(id,${cols}) values ('${uid(710)}','${GRIDEX}','production',true,'PRODAT','54321','GAMMAL','GAMMAL')`).catch((e) => log('seed route', e.message))
    await approveFully(io.db, [GRIDEX])
    log('rutt: bara sender_subaddress ändras', await refusal(io.db, () => io.db.query(`update ediel_route_profiles set sender_subaddress='NY' where id='${uid(710)}'`)))
    log('rutt: svar', short(await decide(io.db, GRIDEX)))
  })
})
describe('utskrift', () => {
  const chunks = () => { const out: string[] = []; let c = ''; for (const l of lines) for (const part of (l + ' ¤ ').match(/.{1,600}/gs) ?? []) { if ((c + part).length > 620) { out.push(c); c = '' } c += part } if (c) out.push(c); return out }
  for (let i = 0; i < 40; i += 1) it(`ut ${String(i).padStart(2, '0')}`, () => { const c = chunks()[i]; if (c) throw new Error(c) })
})
