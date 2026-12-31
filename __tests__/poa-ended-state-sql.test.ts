import { PGlite } from '@electric-sql/pglite'
import { poaEndedStateFixture } from '../scripts/helpers/poa-ended-state-fixture'
import { beforeAll, afterAll, expect, it } from 'vitest'

const db = new PGlite()
beforeAll(async () => {
  await db.exec(poaEndedStateFixture(true))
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

it('revokes historical grants by the bound document or the legacy id and preserves other mandates', async () => {
  const snapshot = () => db.query(
    'SELECT id,status,revoked_at IS NOT NULL AS stamped FROM authorization_scopes WHERE id BETWEEN 90 AND 98 ORDER BY id',
  )
  const ids = [90,91,92,93,94,95,96,97,98]
  expect((await snapshot()).rows).toEqual(ids.map(id => ({ id, status: 'active', stamped: false })))
  await db.exec("UPDATE powers_of_attorney SET status='revoked' WHERE id=90 AND company_id=90")
  expect((await snapshot()).rows).toEqual(ids.map(id => {
    const stamped = ![91,92,98].includes(id)
    return { id, status: stamped ? 'revoked' : 'active', stamped }
  }))
  const active = await db.query("SELECT id FROM authorization_scopes WHERE customer_id=9 AND company_id=90 AND status='active' AND revoked_at IS NULL ORDER BY id")
  expect(active.rows).toEqual([{ id: 91 }, { id: 98 }])
  await expect(db.exec("UPDATE authorization_scopes SET status='active',revoked_at=NULL WHERE id=90")).rejects.toThrow(conflict)
  await expect(db.exec("UPDATE authorization_scopes SET status='active' WHERE id=91")).rejects.toThrow(conflict)
})

it('rejects conflicting or stale identities for a grant even as service_role', async () => {
  await db.exec(`INSERT INTO powers_of_attorney(id,company_id,customer_id,status,revoked_at,valid_to,expires_at) VALUES
    (60,60,6,'signed',NULL,NULL,NULL),(61,60,6,'revoked',NULL,NULL,NULL),
    (62,61,6,'signed',NULL,NULL,NULL),(63,60,7,'signed',NULL,NULL,NULL),
    (64,60,6,'signed',now(),NULL,NULL),(65,60,6,'signed',NULL,current_date-2,NULL),
    (67,60,6,'draft',NULL,NULL,NULL);
    INSERT INTO customer_authorization_documents(id,company_id,customer_id,power_of_attorney_id)
      VALUES(60,60,6,60),(61,60,6,61),(62,61,6,62),(63,60,7,63),(64,60,6,NULL);`)
  const grant = (doc: number | null, metadata: Record<string, unknown>) => db.query(
    `INSERT INTO authorization_scopes(id,company_id,customer_id,authorization_document_id,status,metadata)
     VALUES(60,60,6,$1,'active',$2::jsonb)`, [doc, JSON.stringify(metadata)],
  )
  expect((await db.query(`SELECT expires_at < now() AS expired FROM powers_of_attorney
    WHERE id=66 AND company_id=60 AND customer_id=6 AND status='signed' AND valid_to IS NULL`)).rows)
    .toEqual([{ expired: true }])
  for (const id of [61,62,63,64,65,66,67,68,'malformed']) {
    await expect(grant(null, { powerOfAttorneyId: String(id) })).rejects.toThrow(conflict)
  }
  for (const doc of [61,62,63,64,99]) await expect(grant(doc, {})).rejects.toThrow(conflict)
  await expect(grant(60, { powerOfAttorneyId: '60', power_of_attorney_id: '61' })).rejects.toThrow(conflict)
  await expect(grant(61, { powerOfAttorneyId: '60' })).rejects.toThrow(conflict)
  await expect(grant(62, { powerOfAttorneyId: '62' })).rejects.toThrow(conflict)
  await grant(60, { powerOfAttorneyId: '60', power_of_attorney_id: '60' })
  await expect(db.exec("UPDATE authorization_scopes SET metadata='{}',authorization_document_id=NULL WHERE id=60")).rejects.toThrow(conflict)
  expect((await db.query('SELECT authorization_document_id FROM authorization_scopes WHERE id=60')).rows)
    .toEqual([{ authorization_document_id: 60 }])
})

it('keeps pending verification in draft and allows later activation only for a valid mandate', async () => {
  await db.exec(`INSERT INTO powers_of_attorney(id,company_id,customer_id,status) VALUES(70,70,7,'pending_verification');
    INSERT INTO customer_authorization_documents(id,company_id,customer_id,power_of_attorney_id) VALUES(70,70,7,70);
    INSERT INTO authorization_scopes(id,company_id,customer_id,authorization_document_id,status,metadata)
      VALUES(70,70,7,70,'active','{"power_of_attorney_id":"70"}')`)
  const state = async () => (await db.query('SELECT status FROM authorization_scopes WHERE id=70')).rows
  expect(await state()).toEqual([{ status: 'draft' }])
  await db.exec(`UPDATE powers_of_attorney SET status='signed' WHERE id=70;
    UPDATE authorization_scopes SET status='active',metadata=metadata||'{"powerOfAttorneyId":"70"}' WHERE id=70`)
  expect(await state()).toEqual([{ status: 'active' }])
  await db.exec("UPDATE powers_of_attorney SET status='revoked' WHERE id=70")
  expect(await state()).toEqual([{ status: 'revoked' }])
  await expect(db.exec("UPDATE authorization_scopes SET status='active',revoked_at=NULL WHERE id=70")).rejects.toThrow(conflict)
  expect(await state()).toEqual([{ status: 'revoked' }])
})

it('leaves grants unrelated to a power of attorney alone and keeps functions internal', async () => {
  await db.exec(`INSERT INTO customer_authorization_documents(id,company_id,customer_id,document_type)
      VALUES(80,80,8,'other');
    INSERT INTO authorization_scopes(id,company_id,customer_id,authorization_document_id,status)
      VALUES(80,80,8,80,'active'),(81,80,8,NULL,'active')`)
  expect((await db.query("SELECT id FROM authorization_scopes WHERE company_id=80 AND status='active' ORDER BY id")).rows)
    .toEqual([{ id: 80 }, { id: 81 }])
  const result = await db.query(`SELECT p.prosecdef AS definer,
      has_function_privilege('authenticated',p.oid,'execute') OR has_function_privilege('anon',p.oid,'execute') AS exposed
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
      AND p.proname IN ('gridex_require_current_scope_poa_v1','gridex_power_of_attorney_revoke_scopes_v1')
    ORDER BY p.proname`)
  expect(result.rows).toEqual([{ definer: true, exposed: false }, { definer: false, exposed: false }])
})

it.each(['date', 'timestamptz'] as const)(
  'enforces Stockholm boundaries and narrows linked scopes after the combined migrations (%s)',
  async storage => {
    const local = new PGlite()
    try {
      await local.exec(poaEndedStateFixture(false, storage))
      const [old, start, end, reduced] = storage === 'date'
        ? ['2020-03-29', '2020-03-29', '2099-01-15', '2099-01-10']
        : ['2020-03-29T22:00Z', '2020-03-28T23:00Z', '2099-01-15T23:00Z', '2099-01-10T23:00Z']
      await local.exec("SET ROLE service_role; SET TIME ZONE 'America/Los_Angeles'")
      await local.query(`INSERT INTO powers_of_attorney(id,company_id,customer_id,status,valid_from,valid_to)
        VALUES (10,1,1,'signed',NULL,$1),(11,1,1,'signed',$2,$3)`, [old, start, end])
      const sweep = () => local.query('SELECT public.gridex_expire_overdue_powers_of_attorney_v1(10) AS result')
      expect((await sweep()).rows).toEqual([{ result: { expired: 1 } }])
      expect((await sweep()).rows).toEqual([{ result: { expired: 0 } }])
      expect((await local.query(`SELECT power_of_attorney_id AS id, event_type,
        (payload->>'boundary')::timestamptz = '2020-03-29T22:00Z' AS exact
        FROM power_of_attorney_events`)).rows).toEqual([{ id: 10, event_type: 'expired', exact: true }])

      await local.exec(`INSERT INTO customer_authorization_documents(id,company_id,customer_id,power_of_attorney_id)
        VALUES(11,1,1,11)`)
      const insert = (id: number, from: string | null, to: string | null) => local.query(`
        INSERT INTO authorization_scopes(id,company_id,customer_id,authorization_document_id,status,scope_type,
          valid_from,valid_to,metadata)
        VALUES ($1,1,1,11,'active','supplier_switch_data',$2,$3,
          '{"powerOfAttorneyId":"11","updatedFrom":"power_of_attorney_workflow"}')`, [id, from, to])
      const broken = { code: '55000', message: conflict }
      await expect(insert(1, null, '2099-01-15')).rejects.toMatchObject(broken)
      await expect(insert(1, '2020-03-29', null)).rejects.toMatchObject(broken)
      await expect(insert(1, '2020-03-28', '2099-01-15')).rejects.toMatchObject(broken)
      await expect(insert(1, '2020-03-29', '2099-01-16')).rejects.toMatchObject(broken)
      await insert(1, '2020-03-29', '2099-01-15')
      await expect(insert(2, '2020-03-29', '2099-01-15')).rejects.toMatchObject(broken)
      await insert(2, '2099-01-11', '2099-01-15')
      await local.query('UPDATE powers_of_attorney SET valid_to=$1 WHERE id=11', [reduced])
      await expect(local.exec("UPDATE authorization_scopes SET valid_to='2099-01-11' WHERE id=1"))
        .rejects.toMatchObject(broken)
      expect((await local.query('SELECT id,status,valid_to::text FROM authorization_scopes ORDER BY id')).rows)
        .toEqual([{ id: 1, status: 'active', valid_to: '2099-01-10' },
          { id: 2, status: 'blocked', valid_to: '2099-01-15' }])
    } finally {
      await local.close()
    }
  }, 30000,
)
