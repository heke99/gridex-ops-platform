import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { beforeAll, afterAll, expect, it } from 'vitest'

const db = new PGlite()
beforeAll(async () => {
  const schema = readFileSync('supabase/schema.sql', 'utf8')
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.powers_of_attorney(id int,company_id int,customer_id int,status text,revoked_at timestamptz,
      valid_to date,valid_until date,expires_at timestamptz,signed_at timestamptz,notes text);
    GRANT SELECT, INSERT, UPDATE ON public.powers_of_attorney TO service_role;`)
  const start = schema.indexOf('CREATE FUNCTION public.gridex_power_of_attorney_revocation_stamp_v1()')
  await db.exec(schema.slice(start, schema.indexOf('$$;', start) + 3))
  const trigger = schema.match(/CREATE TRIGGER powers_of_attorney_revocation_stamp_tg [^;]+;/)
  if (!trigger) throw Error('Missing stamp trigger')
  await db.exec(trigger[0])
  const endFn = schema.indexOf('CREATE FUNCTION public.gridex_poa_validity_end_v1(')
  await db.exec(schema.slice(endFn, schema.indexOf('$$;', endFn) + 3))
  await db.exec(readFileSync('supabase/migrations/20270120679101_poa_ended_state.sql', 'utf8'))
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
