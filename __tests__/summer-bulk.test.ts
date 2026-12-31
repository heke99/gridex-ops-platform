import { it, expect } from 'vitest'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { createIsolationDatabase } from './helpers/companyIsolationDatabase'
import { COMPANY } from './helpers/twoCompanySeedGraph'

it('uppstart vid marknadens midnatt är inte ett avbrott, men ett verkligt glapp måste granskas', async () => {
  const db = await createFullCanonicalDatabase()
  try {
    const graph = await createIsolationDatabase(db)
    const point = graph.id('metering_points','A'), company = COMPANY.A
    const read = async (month = '2027-07-01') => (await db.query('select coverage_status from gridex_read_bulk_metering_coverage_v1($1,array[$2]::uuid[],$3::date,\'test\')',[company,point,month])).rows
    await db.exec(`set session_replication_role=replica;
      delete from metering_values;
      update customer_supply_periods set status='active',start_date='2027-07-01',actual_start_date='2027-07-01',
        market_start_at='2027-06-30T23:00Z',end_date=null,actual_end_date=null,market_end_at=null;
      set session_replication_role=origin;`)
    const migration = '20270120680300_market_bulk_coverage.sql'
    if (!isCaptured(migration)) expect(await read()).toEqual([{ coverage_status:'review' }])
    await applyForwardMigration(db, migration)
    expect(await read()).toEqual([{ coverage_status:'empty' }])
    for (const [time, result] of [['22:00','empty'],['23:01','review']]) {
      await db.exec(`set session_replication_role=replica; update customer_supply_periods set market_start_at='2027-06-30T${time}Z'; set session_replication_role=origin;`)
      expect(await read()).toEqual([{ coverage_status:result }])
    }
    await db.exec(`set session_replication_role=replica;
      update customer_supply_periods set status='ended',market_start_at='2027-06-30T23:00Z',
        end_date='2027-07-31',actual_end_date='2027-07-31',market_end_at='2027-07-31T23:00Z';
      set session_replication_role=origin;`)
    expect(await read()).toEqual([{ coverage_status:'empty' }])
    await db.exec(`set session_replication_role=replica;
      update customer_supply_periods set market_end_at='2027-07-31T22:59Z';
      set session_replication_role=origin;`)
    expect(await read()).toEqual([{ coverage_status:'review' }])
    // Den 1 mars sammanfaller klockorna. En civil månad får inte förlängas med en timme.
    await db.exec(`set session_replication_role=replica;
      update customer_supply_periods set source_message_id=null,start_date='2027-03-01',actual_start_date='2027-03-01',
        market_start_at='2027-02-28T23:00Z',end_date='2027-03-31',actual_end_date='2027-03-31',market_end_at='2027-03-31T22:00Z';
      set session_replication_role=origin;`)
    expect(await read('2027-03-01')).toEqual([{ coverage_status:'empty' }])
  } finally { await db.close() }
}, 240_000)
