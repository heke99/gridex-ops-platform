// r443: D43.1, D43.2 (R44.3 rad 145, 146)
// Säkerhetsgranskning av delivery2: S-lägets rader hindrar inte längre gallringen av
// energidelningsärenden. Gallringen (gridex_purge_energy_sharing_cases_v1, ersatt i 20261223700100)
// tar bort de gallrade ärendenas S-händelser, S-relationer och S-poster i samma transaktion och med
// samma urval och revisionsspår; ett ärende som ska bevaras behåller sina S-rader. Mottagna
// S-transaktioner följer lagringsbeslutet för mottaget innehåll (gravsten), utan egen tidsgräns.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  activate, at, caseA, companyA, companyB, createSmodeDb, customerA, operatorA, pointA, prepare, rows, seedCases, uid, z13s, type Row,
} from './helpers/smodeDb'

const AFTER = '2027-04-02T08:00:00Z'
const caseC = uid(33), caseD = uid(34)
let db: PGlite

async function addCase(id: string) {
  await db.query(`INSERT INTO public.energy_sharing_cases (id, company_id, customer_id, metering_point_id, status, notified_at, confirmed_at, created_by)
    VALUES ($1,$2,$3,$4,'bekraftad','2027-01-10T10:00:00Z','2027-01-20T10:00:00Z',$5)`, [id, companyA, customerA, pointA, operatorA])
}
// Gallringen läser databasens now(); bevarandet sätts relativt den.
async function close(id: string, retained: boolean) {
  await db.query(`UPDATE public.energy_sharing_cases SET status = 'avslutad', closed_at = now() - interval '40 months',
    retain_until = now() + ($2 || ' days')::interval WHERE id = $1`, [id, retained ? '365' : '-1'])
}
const purge = (dryRun = false) => db.query<{ r: Row }>(`SELECT public.gridex_purge_energy_sharing_cases_v1($1,$2,$3) r`, [companyA, operatorA, dryRun])
  .then(result => result.rows[0].r)

beforeAll(async () => {
  db = await createSmodeDb()
  await seedCases(db)
  await addCase(caseC)
  await addCase(caseD)
  await activate(db, companyA, '11111')
  // Två ärenden med S-rader (A med relation och händelser, D som ska bevaras) och ett utan (C).
  const a = (await prepare(db, AFTER, z13s('P-1'))).request as Row
  const d = (await prepare(db, AFTER, z13s('P-2', '202704010000', { 208: '33333' }), companyA, operatorA, caseD)).request as Row
  await db.query(`INSERT INTO public.ediel_energy_sharing_s_relations (company_id, environment, request_id, permission_ref, metering_point_id, grid_area,
    relation_start, start_at, decision_time, approved_at) VALUES ($1,'test',$2,'right-P-1',$3,'AAA','202704010000','2027-03-31T23:00:00Z','202704020900','2027-04-02T08:00:00Z')`,
  [companyA, a.id, pointA])
  const relation = (await rows(db, 'ediel_energy_sharing_s_relations', companyA))[0]
  await db.query(`INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, relation_id, profile, outcome, actor_user_id, decided_at)
    VALUES ($1,'test',$2,$3,'Z14S','approved',$4,'2027-04-02T08:00:00Z')`, [companyA, a.id, relation.id, operatorA])
  expect(d.id).toBeTruthy()
  // A och C har passerat bevarandetiden; D ska bevaras till 2031.
  await close(caseA, false)
  await close(caseC, false)
  await close(caseD, true)
}, 60_000)
afterAll(async () => { await db?.close() })

describe('gallring av energidelningsärenden med S-rader', { timeout: 30_000 }, () => {
  it('båda gallringsbara ärendena gallras med sina S-rader; ärendet under bevarande behåller sina', async () => {
    expect(await purge(true)).toMatchObject({ mode: 'dry_run', due: 2, deleted: 0 })
    expect((await rows(db, 'ediel_energy_sharing_s_requests', companyA))).toHaveLength(2)
    expect(await purge()).toMatchObject({ mode: 'execute', due: 2, deleted: 2, sRequests: 1, sRelations: 1 })
    expect((await rows(db, 'energy_sharing_cases', companyA)).map(c => c.id)).toEqual([caseD])
    const requests = await rows(db, 'ediel_energy_sharing_s_requests', companyA)
    expect(requests.map(r => r.case_id)).toEqual([caseD])
    expect(await rows(db, 'ediel_energy_sharing_s_relations', companyA)).toEqual([])
    const events = await rows(db, 'ediel_energy_sharing_s_events', companyA)
    expect(events.filter(e => e.request_id !== null).every(e => e.request_id === requests[0].id)).toBe(true)
    const audit = await rows(db, 'audit_logs', companyA)
    expect(audit.map(a => `${a.entity_type}:${a.action}`).sort()).toEqual([
      'ediel_energy_sharing_s_request:energy_sharing.purged', 'energy_sharing_case:energy_sharing.purged', 'energy_sharing_case:energy_sharing.purged'])
    expect(audit.every(a => (a.metadata as Row).retention === '36_months_after_close')).toBe(true)
    // Omkörning gör ingenting; ett annat bolag påverkas aldrig.
    expect(await purge()).toMatchObject({ due: 0, deleted: 0 })
    expect(await rows(db, 'energy_sharing_cases', companyB)).toHaveLength(1)
  })

  it('mottagen S-transaktion gallras när lagringsbeslutet för meddelandets innehåll verkställs', async () => {
    const message = (await db.query<{ id: string }>(`INSERT INTO public.ediel_messages (company_id, direction, message_family, message_code, environment, status)
      VALUES ($1,'inbound','PRODAT','Z14','test','received') RETURNING id`, [companyA])).rows[0].id
    const other = (await db.query<{ id: string }>(`INSERT INTO public.ediel_messages (company_id, direction, message_family, message_code, environment, status)
      VALUES ($1,'inbound','PRODAT','Z14','test','received') RETURNING id`, [companyA])).rows[0].id
    for (const id of [message, other]) {
      await db.query(`INSERT INTO public.ediel_energy_sharing_s_inbound (company_id, environment, ediel_message_id, line_no, profile, source_reference, fields, hold_reason, created_by)
        VALUES ($1,'test',$2,0,'Z14S',$3,'{"223":"S19"}','awaiting_person',$4)`, [companyA, id, `inbound:${id}:0`, operatorA])
    }
    await db.query(`INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, profile, outcome, source_reference, fields, actor_user_id, decided_at)
      VALUES ($1,'test','Z14S','investigate',$2,'{"223":"S19"}',$3,now())`, [companyA, `inbound:${message}:0`, operatorA])
    const tombstone = (retentionClass: string, id: string) => db.query(`INSERT INTO gridex_ediel_retention.blob_tombstones (retention_class, target_id, company_id, message_id,
      decision_id, review_id, source_hash, target_hash, byte_length, actor_user_id) VALUES ($1,$2,$3,$2,$4,$5,'a','b',1,$6)`, [retentionClass, id, companyA, uid(90), uid(91), operatorA])
    // Ett beslut om transportbytes (annan klass) rör inte S-kopian.
    await tombstone('transport_raw_mime_bytes', message)
    expect(await rows(db, 'ediel_energy_sharing_s_inbound', companyA)).toHaveLength(2)
    await tombstone('received_ediel_message_content', message)
    expect((await rows(db, 'ediel_energy_sharing_s_inbound', companyA)).map(r => r.ediel_message_id)).toEqual([other])
    const event = (await rows(db, 'ediel_energy_sharing_s_events', companyA)).find(e => e.source_reference === `inbound:${message}:0`)
    expect(event).toMatchObject({ fields: null })
    expect((await rows(db, 'audit_logs', companyA)).filter(a => a.action === 'energy_sharing.s_inbound.purged')).toHaveLength(1)
  })
})
