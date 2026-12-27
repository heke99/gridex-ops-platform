import { PGlite } from '@electric-sql/pglite'
import { poaEndedStateFixture } from '../scripts/helpers/poa-ended-state-fixture'
import { beforeAll, afterAll, expect, it } from 'vitest'

const db = new PGlite()
beforeAll(async () => {
  await db.exec(poaEndedStateFixture())
  await db.exec(
    "SET ROLE service_role; INSERT INTO powers_of_attorney VALUES(1,1,1,'signed'),(2,1,1,'draft'),(3,2,2,'revoked'),(4,1,1,'expired'),(5,1,1,'revoked')",
  )
}, 30000)
afterAll(async () => {
  await db.close()
})

it('preserves the original revocation stamp, allows a new mandate and keeps another company unchanged', async () => {
  const snapshot = async () => (await db.query('SELECT * FROM powers_of_attorney WHERE company_id=2')).rows
  const before = await snapshot()
  await db.exec(
    "UPDATE powers_of_attorney SET status='revoked' WHERE id=1 AND company_id=1; UPDATE powers_of_attorney SET status='signed' WHERE id=2 AND company_id=1",
  )
  const rows = (
    await db.query(
      'SELECT status,revoked_at IS NOT NULL AS stamped FROM powers_of_attorney WHERE company_id=1 AND id IN(1,2) ORDER BY id',
    )
  ).rows
  expect(rows).toEqual([
    { status: 'revoked', stamped: true },
    { status: 'signed', stamped: false },
  ])
  expect(await snapshot()).toEqual(before)
})
it.each(['signed', 'draft', 'pending_verification'])(
  'rejects reactivation as %s even by service_role',
  async (status) => {
    await expect(
      db.query('UPDATE powers_of_attorney SET status=$1 WHERE company_id=2 AND id=3', [status]),
    ).rejects.toThrow('power_of_attorney_ended')
  },
)
it('prevents moving or clearing a revocation stamp while allowing notes', async () => {
  await db.exec("UPDATE powers_of_attorney SET notes='Test' WHERE id=5")
  await expect(db.exec('UPDATE powers_of_attorney SET revoked_at=NULL WHERE id=5')).rejects.toThrow(
    'power_of_attorney_ended',
  )
  await expect(
    db.exec("UPDATE powers_of_attorney SET revoked_at=now()+interval '1 day' WHERE id=5"),
  ).rejects.toThrow('power_of_attorney_ended')
})
it('will not reactivate an expired row or extend elapsed validity', async () => {
  await db.exec(
    "INSERT INTO powers_of_attorney(id,company_id,customer_id,status,valid_to) VALUES(6,1,1,'signed',current_date-2)",
  )
  await expect(db.exec("UPDATE powers_of_attorney SET status='signed' WHERE id=4")).rejects.toThrow(
    'power_of_attorney_ended',
  )
  await expect(db.exec('UPDATE powers_of_attorney SET valid_to=current_date+1 WHERE id=6')).rejects.toThrow(
    'power_of_attorney_ended',
  )
  await db.exec("UPDATE powers_of_attorney SET status='expired' WHERE id=6")
})

const moduleId = '00000000-0000-4000-8000-0000000000a1'
const legacyId = '00000000-0000-4000-8000-0000000000a2'
const conflict = 'power_of_attorney_reference_conflict'

function portalInsert(id: number, company: number, accepted: string | null, reference: string | null = 'new') {
  return db.query(
    `INSERT INTO powers_of_attorney(id,company_id,customer_id,contract_id,scope,reference,status,
       accepted_source,accepted_at,legal_bundle_version_document_id,legal_text_version_id,fullmakt_snapshot)
     VALUES($1,$2,21,NULL,'supplier_switch',$3,'signed','customer_portal',$4,$5,$6,
       '{"scopes":["supplier_switch"]}')`,
    [id, company, reference, accepted, moduleId, legacyId],
  )
}

it('requires a new decision after revocation even with a new reference and a null contract', async () => {
  await db.exec(`INSERT INTO powers_of_attorney(id,company_id,customer_id,scope,reference,status,
      revoked_at,legal_text_version_id,signed_scope_snapshot) VALUES
    (20,20,21,'supplier_switch','old','revoked','2001-12-19T08:00:00Z','${legacyId}','[]')`)
  const newer = '2001-12-20T08:00:00Z'
  for (const accepted of [null, '2001-12-18T08:00:00Z', '2001-12-19T08:00:00Z', '2999-01-01T00:00:00Z']) {
    await expect(portalInsert(21, 20, accepted)).rejects.toThrow(conflict)
  }
  await expect(portalInsert(21, 20, newer, 'old')).rejects.toThrow(conflict)
  await expect(portalInsert(21, 20, '2001-12-18T08:00:00Z', null)).rejects.toThrow(conflict)
  await portalInsert(21, 20, newer)
  const result = await db.query(
    `SELECT reference,status,revoked_at='2001-12-19T08:00:00Z' AS original
       FROM powers_of_attorney WHERE company_id=20 ORDER BY id`,
  )
  expect(result.rows).toEqual([
    { reference: 'old', status: 'revoked', original: true },
    { reference: 'new', status: 'signed', original: null },
  ])
})

it('checks history when completing a different draft and when an end time is unknown', async () => {
  await db.exec(`INSERT INTO powers_of_attorney(id,company_id,customer_id,scope,reference,status,
      evidence_payload) VALUES
    (30,30,21,'supplier_switch','old','replaced',
      '{"legal_bundle_version_document_id":"${moduleId}","scopes":[" Supplier_Switch "]}'),
    (31,30,21,'supplier_switch','new','draft','{}')`)
  await expect(portalInsert(32, 30, '2001-12-20T08:00:00Z')).rejects.toThrow(conflict)
  await expect(db.exec(`UPDATE powers_of_attorney SET status='signed',accepted_source='customer_portal',
    accepted_at='2001-12-20T08:00:00Z',legal_bundle_version_document_id='${moduleId}',
    fullmakt_snapshot='{"scopes":["supplier_switch"]}' WHERE id=31`)).rejects.toThrow(conflict)
  expect((await db.query('SELECT status FROM powers_of_attorney WHERE id=31')).rows).toEqual([{ status: 'draft' }])
})

it('checks elapsed validity at the Stockholm boundary even before the expiry sweep', async () => {
  await db.exec(`INSERT INTO powers_of_attorney(id,company_id,customer_id,scope,status,valid_until)
    VALUES(40,40,21,'supplier_switch','signed','2001-12-19')`)
  await expect(portalInsert(41, 40, '2001-12-19T23:00:00Z')).rejects.toThrow(conflict)
  await portalInsert(41, 40, '2001-12-19T23:00:01Z')
})

it('does not mix companies, customers, contracts, documents or disjoint scopes', async () => {
  await db.exec(`INSERT INTO powers_of_attorney(id,company_id,customer_id,contract_id,scope,status,
      legal_bundle_version_document_id,signed_scope_snapshot) VALUES
    (50,51,21,NULL,'supplier_switch','revoked',NULL,NULL),
    (51,50,22,NULL,'supplier_switch','revoked',NULL,NULL),
    (52,50,21,3,'supplier_switch','revoked',NULL,NULL),
    (53,50,21,NULL,'facility_information_lookup','revoked',NULL,NULL),
    (54,50,21,NULL,'supplier_switch','revoked','00000000-0000-4000-8000-0000000000b1',NULL),
    (55,50,21,NULL,'supplier_switch','revoked',NULL,'["facility_information_lookup"]')`)
  await portalInsert(56, 50, '2001-12-18T08:00:00Z')
  const rows = await db.query('SELECT id FROM powers_of_attorney WHERE id BETWEEN 50 AND 56 AND status=\'signed\'')
  expect(rows.rows).toEqual([{ id: 56 }])
})
